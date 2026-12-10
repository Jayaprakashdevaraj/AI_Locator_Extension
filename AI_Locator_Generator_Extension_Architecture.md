# AI-Powered Locator Identification & Automation Code Generator
## Architecture and Development Blueprint

**Document type:** Solution Architecture  
**Version:** 1.0  
**Status:** Baseline architecture based on the supplied requirements and 30 confirmed decisions  
**Primary audience:** SDET / QA Automation Engineers, Extension Developers, AI Engineers  
**Initial product focus:** Browser extension for intelligent locator identification and project-aware automation code generation

---

## 1. Executive Summary

The product is an AI-powered browser extension that helps automation engineers inspect web elements, identify reliable locators, validate those locators, and generate maintainable automation code that fits an existing test automation project.

The initial product focus is Selenium Java, Cucumber BDD, and Page Object Model (POM). The architecture is intentionally extensible to Python, TypeScript, JavaScript, Selenium, Playwright, Cypress, and additional LLM providers.

The extension is not intended to be a generic code chatbot. Its core value is the connection between:

1. The actual webpage DOM and the element selected by the tester.
2. Locator candidates and evidence-based quality/validation results.
3. The user's existing automation project and its established conventions.
4. Generated Feature Files, Step Definitions, Page Classes, and supporting utilities.
5. A controlled workflow that previews, validates, and applies changes only after user approval.

The recommended architecture is a **Manifest V3 browser extension with a Side Panel UI, a background service worker, content-script inspection agents, a modular core engine, a unified LLM Gateway, and adapter-based project/code-generation modules**.

## 2. Product Goals

### 2.1 Primary goals

- Reduce manual DOM inspection and locator identification effort.
- Generate multiple locator candidates and rank them transparently.
- Prefer unique, stable, readable, and maintainable locators.
- Detect dynamic attributes and explain locator risks.
- Validate locators against the inspected DOM and, where possible, the live page.
- Understand open Shadow DOM, nested Shadow DOM, iframes, and nested iframes within browser security limits.
- Generate Selenium Java locator declarations and reusable POM methods.
- Generate Cucumber Feature Files and Step Definitions when selected.
- Analyze an existing automation project before generating or changing code.
- Preview changes, detect conflicts, and require approval before applying them.
- Support configurable LLM providers, models, usage limits, and cost controls.
- Keep project data and credentials protected.

### 2.2 Non-goals for the first release

- Replacing a complete IDE or test execution platform.
- Guaranteeing locator stability from one DOM snapshot.
- Accessing or bypassing closed Shadow DOM.
- Guaranteeing cross-browser behavior without testing in those browsers.
- Automatically modifying project files without user approval.
- Automatically inventing business rules, expected results, test data, or dependencies.
- Treating AI-generated code as tested code without actual validation.

## 3. Source Requirements and Confirmed Decisions

This architecture preserves the terminology and intent in the supplied requirements: HTML/DOM inspection, XPath, CSS selectors, dynamic elements, Shadow DOM, iframes, WebElements, JavaScript DOM inspection, Browser DevTools, Code Generator and Settings tabs, Feature File and Page Class selections, Inspect and Generate actions, natural-language instructions, GitHub/project context, languages, automation frameworks, LLM providers, model selection, and API-key configuration.

### 3.1 Confirmed decisions from the 30-question discovery

| # | Area | Confirmed choice | Architecture consequence |
|---:|---|---|---|
| 1 | Browser support | Chromium-based browsers: Chrome, Edge, Brave | Manifest V3 Chromium-first implementation; isolate browser-specific APIs behind an adapter |
| 2 | Main UI | Browser Side Panel | Persistent Code Generator and Settings experience |
| 3 | DOM inspection | Hybrid inspection | Visual picker, area-based inspection, targeted DOM extraction, optional broader extraction |
| 4 | Automation framework | Hybrid detection and override | Detect project framework using evidence; allow manual override and explicit multi-framework output |
| 5 | Programming languages | Hybrid detection and override | Language-neutral intermediate representation plus language-specific generators |
| 6 | LLM architecture | Unified LLM Gateway | Common provider interface with OpenAI, Claude, and Groq adapters |
| 7 | API key setup | Manual and automatic configuration assistance | Detect configuration references, not silently extract or transmit plaintext secrets; manual override and connection test |
| 8 | Project sources | Multiple sources | Public GitHub URL, private GitHub through authorized OAuth, and user-selected ZIP upload |
| 9 | Generated output | Complete automation package | Feature, Step Definition, Page Class, and only necessary supporting utilities |
| 10 | Test instructions | Advanced natural-language instruction engine | Convert instructions into explicit generation requirements; ask or mark assumptions when expected results/data are missing |
| 11 | Locator candidates | Multiple candidates with quality scores | Show ranked alternatives and allow user selection |
| 12 | Locator validation | Advanced validation | Syntax, DOM match count, live validation, expected-element comparison, explicit validation statuses |
| 13 | Dynamic locators | Advanced dynamic locator intelligence | Attribute-pattern detection, DOM relationship analysis, multiple samples when available, risk scoring |
| 14 | Shadow DOM / iframes | Advanced nested DOM intelligence | Traverse accessible open roots and nested frames; generate required context code; report inaccessible cases |
| 15 | Project analysis | Advanced project-aware generation | Analyze structure, conventions, reusable code, dependencies, and references before generating |
| 16 | Applying code | Advanced controlled integration | Diff preview, conflict checks, backup/rollback, user approval, operation history |
| 17 | Code validation | Advanced quality validation | Static checks and available build/compile checks; report what was and was not executed |
| 18 | Context | Advanced context management | Session and project context, selective retrieval, project isolation, user controls |
| 19 | Provider failure | Advanced resilience | Configured-provider fallback, retries, backoff, quotas, health, and cost safeguards |
| 20 | Cost control | Advanced AI cost management | Usage, budget, model, project/feature tracking, caching, and request blocking at configured limits |
| 21 | Security | Enterprise-grade security architecture | Least privilege, secret masking, CSP, isolation, consent, audit and retention controls |
| 22 | Model selection | Intelligent model selection | Manual choice plus task-based recommendations and transparent automatic selection |
| 23 | Element selection | Advanced element inspection | Visual picker, DOM selection, multiple selection, area inspection, manual DOM input |
| 24 | Cucumber | Advanced BDD intelligence | Scenario types, Examples, DataTables, reusable-step detection, duplicate detection and traceability |
| 25 | POM | Advanced POM intelligence | Respect existing Page Factory or By conventions, waits, utilities, SOLID, and project patterns |
| 26 | Browser compatibility | Advanced cross-browser intelligence | Compare browser DOM/validation evidence and report risks; do not claim untested compatibility |
| 27 | Locator reuse | Advanced locator library | Searchable, grouped, versioned locator repository with import/export and project integration |
| 28 | Diagnostics | Advanced diagnostic and recovery | Categorized errors, safe logs, recovery steps, retry controls and diagnostic reports |
| 29 | Extensibility | Advanced extensible architecture | Modular core, plugin-ready interfaces, versioned internal contracts and adapters |
| 30 | Delivery strategy | Advanced roadmap-driven development | Phased implementation, acceptance criteria, test gates and working releases |

### 3.2 Explicit product choices

- Initial browser target: Chromium-based browsers.
- Initial UI: Side Panel with **Code Generator** and **Settings**.
- Initial supported languages in Settings: Java, Python, TypeScript, JavaScript.
- Initial automation framework options: Selenium, Playwright, Cypress.
- Initial LLM provider options: OpenAI, Claude, Groq.
- Initial code-generation emphasis: Selenium Java + Cucumber BDD + POM.
- Project input sources: public GitHub URL, private GitHub through OAuth, and ZIP upload.
- Code changes: preview and explicit approval required.
- Default project analysis mode: read-only.

The architecture must not imply that every language/framework combination is equally mature in the first release. The UI may expose a capability only when its adapter is implemented and tested.

---

## 4. User Experience Architecture

### 4.1 Main Side Panel

The Side Panel contains two primary tabs.

#### Code Generator tab

Recommended layout:

1. **Output selection**
   - Feature File checkbox
   - Page Class checkbox
   - Step Definition checkbox (recommended addition because Feature + Page Class alone leaves the Cucumber mapping layer incomplete)
   - Supporting Utilities (generated only when required and explicitly shown)

2. **Project source**
   - Select existing project
   - Public GitHub repository URL
   - Private GitHub connection
   - Upload ZIP
   - Show detected language, framework, build tool, and project confidence

3. **Inspection controls**
   - Inspect button
   - Element picker / area selection mode
   - Selected element list
   - DOM scope preview
   - Clear selection

4. **Natural-language instruction**
   - Example: “Generate positive and negative login scenarios using three supplied test-data rows. Use Scenario Outline and Examples.”
   - Preserve the user's instruction and link it to the current inspection session.

5. **Generate button**
   - Disabled until required inputs are available.
   - Shows progress and actionable errors.
   - Does not imply successful validation merely because generation completed.

6. **Results workspace**
   - Locator candidates and scores
   - Selected locator details
   - Generated files
   - Validation status
   - Diff / conflict review
   - Apply changes action

#### Settings tab

- Provider selection: OpenAI, Claude, Groq.
- Model selection populated from provider-supported models or a maintained model catalogue.
- API key entry and connection test.
- Primary and secondary provider configuration.
- Cost-versus-quality preference.
- Daily/monthly budget and request limits.
- Language and framework defaults.
- Browser validation settings.
- Privacy, retention, and context controls.
- Diagnostic logging controls.

### 4.2 Important UI behavior

- The **Inspect** action enters element-selection mode.
- The **Generate** action uses the selected elements, project context, output checkboxes, and user instruction.
- The selected element and its evidence remain visible during the workflow.
- Multiple selected elements must remain individually identifiable.
- Users can remove an element from the selection without restarting inspection.
- Generation results must show provenance: selected DOM element, chosen locator, project files used as context, and assumptions.
- The extension must show separate statuses for generated, syntax-validated, DOM-validated, intended-element-verified, compiled, and test-executed outputs.

---

## 5. High-Level System Architecture

```mermaid
flowchart TB
    U[Tester] --> UI[Browser Side Panel UI]
    UI <--> BG[Background Service Worker]
    BG <--> CS[Content Script Inspection Agent]
    CS --> DOM[Page DOM / Open Shadow Roots / Frames]
    BG --> CORE[Extension Core Orchestrator]
    CORE --> INSPECT[DOM Inspection & Normalization]
    CORE --> LOC[Locator Intelligence Engine]
    CORE --> PROJECT[Project Context Engine]
    CORE --> GEN[Code Generation Engine]
    CORE --> VALID[Validation Engine]
    CORE --> STORE[Local Project & Session Store]
    CORE --> GATEWAY[Unified LLM Gateway]
    GATEWAY --> OPENAI[OpenAI Adapter]
    GATEWAY --> CLAUDE[Claude Adapter]
    GATEWAY --> GROQ[Groq Adapter]
    PROJECT --> SOURCE[GitHub / ZIP / User-selected project]
    GEN --> DIFF[Diff & Change Manager]
    DIFF --> UI
    VALID --> UI
```

### 5.1 Architectural layers

1. **Presentation layer:** Side Panel, settings, inspection overlay, locator results, code preview and diagnostics.
2. **Browser integration layer:** Manifest V3 service worker, content scripts, scripting and tabs/side-panel adapters.
3. **Domain/core layer:** Session orchestration, DOM model, locator scoring, project context, code generation, validation and policy enforcement.
4. **AI integration layer:** Unified LLM Gateway, provider adapters, model catalogue, prompt/context construction and usage tracking.
5. **Project integration layer:** GitHub/ZIP ingestion, project analysis, file model, diff application, backup and rollback.
6. **Persistence layer:** Local settings, session state, project metadata, locator library, operation history and optional encrypted context.

### 5.2 Key architecture principle

The LLM is an assistant to deterministic engineering components, not the authority for facts that can be checked programmatically. DOM match counts, file existence, duplicate detection, syntax checks, and build results should come from tools and deterministic validators wherever possible. The LLM may explain findings, rank trade-offs, or propose code, but must not fabricate validation evidence.

---

## 6. Recommended Technology Stack

These are architectural recommendations, not requirements stated verbatim in the source file.

| Area | Recommended starting point | Notes |
|---|---|---|
| Browser extension | TypeScript + Chrome Extension Manifest V3 | Chromium-first; isolate browser APIs |
| UI | React + TypeScript | Componentized Side Panel |
| Build tooling | Vite or equivalent extension build setup | Ensure MV3 output and service-worker constraints |
| State | Lightweight typed store (for example Zustand) | Keep session state explicit |
| Validation schemas | Zod or equivalent | Validate messages, settings and AI outputs |
| Local persistence | `chrome.storage.local` for non-secret settings and metadata | Do not treat it as a secure vault for high-value secrets |
| DOM inspection | Content scripts + `chrome.scripting` where permitted | Respect origin permissions and browser security boundaries |
| GitHub | OAuth authorization flow with minimal scopes | Never embed client secrets in extension code |
| ZIP import | User-selected ZIP and bounded archive extraction | Enforce size, path traversal and file-type protections |
| Java validation | Maven/Gradle commands in an explicitly authorized local execution environment | Browser extensions alone cannot safely execute arbitrary local builds |
| AI integration | Unified LLM Gateway with provider adapters | Provider APIs and model availability change over time |
| Testing | Vitest/Jest, Playwright for extension E2E where suitable | Add browser-specific smoke tests |

### 6.1 Important execution boundary

A browser extension cannot simply read arbitrary local folders or run Maven/Gradle commands on the user's machine. For local project folder access and build validation, use an explicit user-selected directory capability where supported, or a separately installed local companion/IDE integration with a clear permission boundary. ZIP upload and GitHub retrieval are simpler first-release options.

Do not promise direct local-project editing or build execution until that integration is implemented and tested.

---

## 7. Core Modules and Responsibilities

### 7.1 Extension Shell

Responsibilities:
- Manifest V3 lifecycle.
- Side Panel registration.
- Browser permissions.
- Message routing.
- Browser-specific adapter boundary.
- Content-script injection and teardown.

### 7.2 Element Inspection Agent

Responsibilities:
- Visual hover highlighting.
- Click-to-select.
- Multi-select.
- Area-based inspection.
- Capture selected node attributes, text, role, accessible name where available, parent/child relationships and relevant DOM context.
- Detect iframe and Shadow DOM boundaries.
- Extract a bounded, relevant DOM fragment rather than sending an entire page by default.
- Preserve a stable inspection-session identifier.

Limitations:
- Closed Shadow DOM is not generally inspectable.
- Cross-origin frames require browser-permitted access and appropriate host permissions; otherwise report the boundary.
- Virtualized or dynamically rendered content may require the user to scroll or trigger rendering before inspection.
- Sensitive form values must be redacted or excluded by default.

### 7.3 DOM Normalization Engine

Convert browser-specific DOM observations into a normalized, language-neutral representation.

Example:

```ts
interface InspectedElement {
  inspectionId: string;
  tagName: string;
  attributes: Record<string, string>;
  visibleText?: string;
  accessibleName?: string;
  role?: string;
  inputType?: string;
  parentPath: DomNodeSummary[];
  siblingSummary?: DomNodeSummary[];
  framePath: FrameBoundary[];
  shadowPath: ShadowBoundary[];
  boundingBox?: { x: number; y: number; width: number; height: number };
  capturedAt: string;
}
```

The representation should avoid storing unnecessary page content. Sensitive attributes and values should be filtered before persistence or LLM transmission.

### 7.4 Locator Intelligence Engine

Responsibilities:
- Generate ID, name, class, tag, link text, partial link text, XPath and CSS candidates as applicable.
- Generate relationship-based XPath/CSS candidates.
- Detect fragile absolute XPath and positional selectors.
- Detect likely dynamic attribute patterns.
- Score candidates and explain the score.
- Validate candidate match count against available DOM.
- Preserve a relationship to the originally selected element.

#### Locator candidate model

```ts
interface LocatorCandidate {
  strategy: "id" | "name" | "className" | "css" | "xpath" |
            "linkText" | "partialLinkText" | "role" | "text";
  expression: string;
  score: number;
  matchCount?: number;
  uniqueness: "unique" | "multiple" | "no-match" | "unknown";
  stability: "high" | "medium" | "low" | "unknown";
  readability: "high" | "medium" | "low";
  maintainability: "high" | "medium" | "low";
  dynamicAttributeRisk: "high" | "medium" | "low" | "unknown";
  rationale: string[];
  validation: LocatorValidationState;
}
```

#### Recommended scoring model

Use a configurable weighted score. Initial suggested weights:

| Dimension | Suggested weight |
|---|---:|
| Uniqueness / exact match | 30% |
| Stability evidence | 25% |
| Readability | 15% |
| Maintainability | 15% |
| DOM relationship quality | 10% |
| Dynamic attribute risk | 5% |

These weights are a starting heuristic, not a scientific guarantee. The score must not conceal hard failures:
- `matchCount = 0`: candidate is not usable for the current DOM.
- `matchCount > 1`: candidate is ambiguous and must be flagged.
- Intended-element verification failure: do not label it verified.
- Unknown match count: do not claim uniqueness.

A unique locator is not necessarily a stable locator. A stable locator is not necessarily the locator for the intended element. Keep those concepts separate.

### 7.5 Dynamic Attribute Analyzer

Responsibilities:
- Identify likely generated IDs/classes and volatile attribute patterns.
- Compare multiple captures of the same logical element when available.
- Separate evidence from inference.
- Suggest stable attributes and structural alternatives.
- Flag when only one snapshot is available.

Do not label an attribute “proven stable” based on one DOM sample. Use confidence language such as “likely stable” or “stability not yet established.”

### 7.6 Shadow DOM and Frame Resolver

Responsibilities:
- Traverse accessible open Shadow Roots.
- Track nested Shadow Root boundaries.
- Identify frame boundaries and nested frame paths.
- Produce framework-specific traversal or frame-switching instructions.
- Clearly report inaccessible closed roots or cross-origin restrictions.

For Selenium Java, generated code may need `getShadowRoot()` and frame switching using the existing project's driver utilities. Do not create a second driver or duplicate frame utilities if the project already has them.

### 7.7 Project Context Engine

Supported initial project sources:
1. Public GitHub repository URL.
2. Private GitHub repository using explicit OAuth authorization.
3. User-uploaded ZIP archive.

Analyze:
- Folder and package structure.
- `pom.xml`, Gradle files, `package.json`, and other relevant manifests.
- Java/language version where detectable.
- Selenium, Cucumber, Playwright, Cypress and related dependency versions.
- Feature Files.
- Step Definition classes.
- Page Classes.
- Base classes, hooks, driver factories and wait utilities.
- Naming conventions and code style.
- Existing locators and reusable methods.
- Build/test commands when documented.

Output a **Project Context Manifest** with evidence and confidence:

```ts
interface ProjectContextManifest {
  projectId: string;
  sourceType: "github-public" | "github-private" | "zip" | "local-companion";
  detectedLanguage?: string;
  detectedFramework?: string;
  buildTool?: string;
  versions: Record<string, string>;
  conventions: string[];
  reusableComponents: ReusableComponent[];
  files: ProjectFileSummary[];
  assumptions: string[];
  detectionConfidence: number;
}
```

Do not infer Selenium solely because a `pom.xml` exists. Require relevant dependencies or code evidence. Allow the user to override detection.

### 7.8 BDD Generation Engine

Responsibilities:
- Convert user instructions into a structured test-generation brief.
- Generate Given/When/Then scenarios.
- Support Scenario, Scenario Outline, Examples, DataTable, Background, tags and reusable steps.
- Identify existing matching Step Definitions before creating new ones.
- Detect duplicate or ambiguous steps.
- Map steps to Page Object methods.
- Maintain traceability across Feature File, Step Definition and Page Class.

Do not invent expected results, test data, business rules, or validation messages. Ask a focused question or mark the missing detail as an explicit assumption.

### 7.9 POM Code Generation Engine

Responsibilities:
- Respect the existing project’s `By` or Page Factory convention.
- Generate locator declarations and reusable interaction methods.
- Reuse existing base classes, wait helpers, driver management and utilities.
- Keep business/test logic out of Page Classes.
- Follow existing naming, imports, visibility and constructor patterns.
- Avoid unnecessary classes and duplicate methods.
- Apply SOLID and clean-code principles without imposing a wholesale redesign on an existing project.

### 7.10 Code Assembly and Change Manager

Responsibilities:
- Assemble selected outputs.
- Resolve intended file paths based on project conventions.
- Show complete file content and line-level diffs.
- Detect conflicting edits and stale project snapshots.
- Require explicit approval before applying changes.
- Create backups or reversible patches where the execution environment supports them.
- Maintain operation history.
- Support rollback where technically possible.

Default mode is preview-only. No automatic writes.

### 7.11 Validation Engine

Validation stages:

| Status | Meaning |
|---|---|
| Generated | Content was produced; no validation claim |
| Syntax Validated | Syntax/parser check passed for the relevant language |
| DOM Validated | Locator was evaluated against the captured DOM and match count recorded |
| Intended Element Verified | Locator resolved to the originally selected element in the current validation context |
| Static Checks Passed | Available static checks passed |
| Build/Compile Passed | Actual project build/compile command completed successfully |
| Test Executed | Relevant test was actually executed |
| Test Passed | Executed test reported pass |

A later status must not be inferred from an earlier status. For example, syntax validation does not prove compilation, and compilation does not prove test correctness.

Validation must record:
- Tool and version.
- Timestamp.
- Target browser/project snapshot.
- Command executed, where applicable.
- Exit code and relevant output.
- Scope and limitations.

### 7.12 Locator Library

Store:
- Locator expression and strategy.
- Page/component grouping.
- Target description.
- DOM context fingerprint or safe reference.
- Validation state and timestamp.
- Stability evidence.
- Project and framework mapping.
- Version history.
- Source inspection session.

Support search, filter, import, export, duplicate detection and reuse. Avoid storing raw sensitive DOM or form values by default.

### 7.13 Unified LLM Gateway

Common interface:

```ts
interface LlmProvider {
  listModels(): Promise<ModelInfo[]>;
  testConnection(): Promise<ProviderHealth>;
  generate(request: LlmRequest): Promise<LlmResponse>;
  estimateUsage?(request: LlmRequest): Promise<UsageEstimate>;
}
```

Adapters:
- OpenAI adapter.
- Claude adapter.
- Groq adapter.

Gateway responsibilities:
- Provider/model routing.
- Task-based model recommendations.
- Configured fallback.
- Retry/backoff for transient errors.
- Timeout and rate-limit handling.
- Usage and cost estimates.
- Budget enforcement.
- Request/response normalization.
- Redaction and policy checks.
- Provider-specific error translation.

Automatic fallback must only use providers and models explicitly configured and authorized by the user. Never silently route confidential data to an unapproved provider or incur unexpected paid usage.

### 7.14 Context Manager

Maintain:
- Current inspection session.
- Selected elements and locator candidates.
- User instructions.
- Project context manifest.
- Generated artifacts and prior diffs.
- User-approved conventions and decisions.

Use selective retrieval, not “send all history every time.” Isolate context by project. Provide controls to review, clear, export or delete stored context. Never store API keys, tokens or passwords in conversation context.

---

## 8. Recommended Repository / Folder Structure

This is a proposed implementation structure. It is not a claim about an existing repository.

```text
locator-ai-extension/
├── public/
│   ├── manifest.json
│   └── icons/
├── src/
│   ├── background/
│   │   ├── service-worker.ts
│   │   ├── message-router.ts
│   │   └── lifecycle.ts
│   ├── content/
│   │   ├── inspection-agent.ts
│   │   ├── element-picker.ts
│   │   ├── highlight-overlay.ts
│   │   ├── dom-extractor.ts
│   │   ├── shadow-dom-resolver.ts
│   │   └── frame-resolver.ts
│   ├── sidepanel/
│   │   ├── App.tsx
│   │   ├── pages/
│   │   │   ├── CodeGenerator.tsx
│   │   │   └── Settings.tsx
│   │   ├── components/
│   │   │   ├── OutputSelector.tsx
│   │   │   ├── ProjectSourcePicker.tsx
│   │   │   ├── InspectionToolbar.tsx
│   │   │   ├── SelectedElements.tsx
│   │   │   ├── LocatorCandidates.tsx
│   │   │   ├── ValidationStatus.tsx
│   │   │   ├── CodePreview.tsx
│   │   │   ├── DiffViewer.tsx
│   │   │   └── DiagnosticsPanel.tsx
│   │   └── state/
│   ├── core/
│   │   ├── orchestrator/
│   │   ├── messaging/
│   │   ├── session/
│   │   ├── context/
│   │   ├── policies/
│   │   └── errors/
│   ├── dom/
│   │   ├── models/
│   │   ├── normalization/
│   │   ├── extraction/
│   │   └── fingerprinting/
│   ├── locator/
│   │   ├── candidate-generators/
│   │   ├── scoring/
│   │   ├── dynamic-analysis/
│   │   ├── validation/
│   │   └── library/
│   ├── project/
│   │   ├── ingestion/
│   │   ├── github/
│   │   ├── zip/
│   │   ├── detection/
│   │   ├── analysis/
│   │   └── manifest/
│   ├── generation/
│   │   ├── instruction-parser/
│   │   ├── intermediate-representation/
│   │   ├── bdd/
│   │   ├── pom/
│   │   ├── assembly/
│   │   └── templates/
│   ├── adapters/
│   │   ├── browsers/
│   │   ├── frameworks/
│   │   │   ├── selenium/
│   │   │   ├── playwright/
│   │   │   └── cypress/
│   │   ├── languages/
│   │   │   ├── java/
│   │   │   ├── python/
│   │   │   ├── typescript/
│   │   │   └── javascript/
│   │   └── llm/
│   │       ├── gateway/
│   │       ├── openai/
│   │       ├── claude/
│   │       └── groq/
│   ├── validation/
│   │   ├── syntax/
│   │   ├── static/
│   │   ├── build/
│   │   └── execution/
│   ├── integrations/
│   │   ├── github/
│   │   └── local-companion-contract/
│   ├── storage/
│   │   ├── settings/
│   │   ├── sessions/
│   │   ├── projects/
│   │   ├── locator-library/
│   │   └── audit/
│   ├── security/
│   │   ├── redaction/
│   │   ├── permissions/
│   │   ├── validation/
│   │   └── retention/
│   └── shared/
│       ├── types/
│       ├── schemas/
│       ├── constants/
│       └── utils/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── browser/
│   ├── fixtures/
│   └── security/
├── docs/
│   ├── architecture/
│   ├── decisions/
│   ├── threat-model/
│   └── user-guide/
├── package.json
├── tsconfig.json
└── README.md
```

Do not create every folder as an empty placeholder on day one. Add modules when their phase begins and keep each module independently testable.

---

## 9. Main End-to-End Workflows

### 9.1 Locator identification workflow

```mermaid
sequenceDiagram
    actor Tester
    participant UI as Side Panel
    participant BG as Service Worker
    participant Agent as Content Agent
    participant DOM as DOM
    participant Engine as Locator Engine

    Tester->>UI: Click Inspect
    UI->>BG: Start inspection session
    BG->>Agent: Enable element picker
    Tester->>Agent: Hover and select element
    Agent->>DOM: Read selected node and bounded context
    DOM-->>Agent: DOM evidence
    Agent-->>BG: Normalized inspection payload
    BG-->>UI: Selected element details
    UI->>Engine: Generate locator candidates
    Engine->>DOM: Evaluate candidate match counts
    DOM-->>Engine: Match counts and target comparison
    Engine-->>UI: Ranked candidates and evidence
    Tester->>UI: Select locator
```

### 9.2 Code generation workflow

1. User selects a project source.
2. Project Context Engine ingests and analyzes the project.
3. User inspects one or more webpage elements.
4. Locator Engine generates and scores candidates.
5. User selects a locator or accepts a recommendation.
6. User selects Feature File, Page Class, Step Definition and any required output.
7. User enters natural-language instructions.
8. Instruction Parser converts the request into a structured generation brief.
9. Context Manager retrieves only relevant project conventions and reusable code.
10. LLM Gateway generates a structured proposal.
11. Deterministic code assembly creates candidate files.
12. Validation Engine performs available checks.
13. Change Manager displays diffs, assumptions, conflicts and validation statuses.
14. User edits and approves.
15. The authorized project integration applies the changes.
16. Operation history records the change and rollback information where supported.

### 9.3 Controlled file-application workflow

- Read the current file version.
- Generate a patch against that version.
- Check whether the file changed since analysis.
- If changed, stop and refresh/reconcile; do not blindly overwrite.
- Show the full diff.
- Require explicit user approval.
- Create a backup or reversible patch when supported.
- Apply the patch.
- Re-read and validate the resulting file.
- Record the operation and rollback reference.

---

## 10. Language-Neutral Intermediate Representation

Do not generate every framework directly from raw prompt text. First create a typed intermediate representation (IR). Then use adapters to produce language/framework-specific output.

Example:

```ts
interface AutomationArtifactPlan {
  projectId: string;
  targetElements: InspectedElement[];
  selectedLocators: LocatorCandidate[];
  featureFile?: FeaturePlan;
  pageObject?: PageObjectPlan;
  stepDefinitions?: StepDefinitionPlan;
  supportingUtilities: UtilityRequirement[];
  assumptions: string[];
  outputTargets: OutputTarget[];
}

interface PageObjectPlan {
  className: string;
  packageName?: string;
  locatorDeclarations: LocatorDeclaration[];
  methods: PageMethodPlan[];
  reuseReferences: string[];
}

interface FeaturePlan {
  featureName: string;
  scenarios: ScenarioPlan[];
}

interface StepDefinitionPlan {
  stepPatterns: StepPatternPlan[];
  pageMethodReferences: string[];
}
```

This separates requirement interpretation from code syntax. A Java generator and a Python generator can consume the same plan, while each framework adapter applies its own idioms.

---

## 11. Locator Quality and Validation Rules

### 11.1 Candidate ranking

Every candidate should show:
- Strategy and expression.
- Match count.
- Uniqueness result.
- Stability estimate and evidence.
- Dynamic-attribute risk.
- Readability and maintainability.
- DOM relationship used.
- Rationale and warnings.

### 11.2 Validation state model

```ts
type LocatorValidationState =
  | "generated"
  | "syntax-validated"
  | "dom-validated"
  | "intended-element-verified"
  | "failed"
  | "not-validated";
```

Keep code validation and locator validation as separate dimensions. A locator can be DOM-validated while the generated Java code has not been compiled.

### 11.3 Example locator result

Given:

```html
<button id="loginBtn" class="btn primary" type="submit">Login</button>
```

Possible candidates include:

```java
By.id("loginBtn");
By.cssSelector("button#loginBtn");
By.cssSelector("button[type='submit']");
By.xpath("//button[@id='loginBtn']");
```

The system must evaluate the actual DOM before reporting match count. It must not assume that a candidate is unique based only on the string expression or a language-model response.

### 11.4 Intended-element verification

Where feasible, compare the resolved node to the originally selected node using an inspection-session reference and DOM identity evidence. If navigation, rerendering, or a page update invalidates that evidence, mark the result stale or unverified and ask the user to re-inspect.

---

## 12. LLM Prompt and Output Contract

### 12.1 Prompt construction

Each LLM request should include only the minimum required:
- User's instruction.
- Selected output types.
- Relevant inspected element data.
- Candidate locators and deterministic validation evidence.
- Relevant project manifest and selected source snippets.
- Existing reusable methods/classes relevant to the requested output.
- Explicit constraints and assumptions.

Do not send entire repositories or full webpages by default.

### 12.2 Structured output

Require schema-constrained JSON or another validated structured format from the model. Validate it before code assembly.

Example high-level response:

```json
{
  "summary": "Generate a login page interaction",
  "assumptions": [],
  "artifacts": [
    {
      "type": "page-method",
      "target": "src/test/java/pages/LoginPage.java",
      "content": "..."
    },
    {
      "type": "step-definition",
      "target": "src/test/java/steps/LoginSteps.java",
      "content": "..."
    },
    {
      "type": "feature",
      "target": "src/test/resources/features/login.feature",
      "content": "..."
    }
  ],
  "validationRequests": [
    "java-syntax",
    "project-reference-check"
  ]
}
```

The model's proposed target paths and validation claims are untrusted input. Resolve paths against the authorized project root, validate file types, reject path traversal, and independently run validators.

---

## 13. Security, Privacy and Trust

### 13.1 Threat areas

- Malicious webpage content attempting prompt injection.
- Untrusted repository content and build scripts.
- API key leakage.
- Sensitive DOM values and authentication tokens.
- Overbroad browser host permissions.
- Cross-origin frame boundaries.
- ZIP path traversal and archive bombs.
- Unsafe generated code or shell commands.
- Stale project snapshots and accidental file overwrites.
- Provider fallback sending data to a different destination.

### 13.2 Required controls

- Least-privilege Manifest V3 permissions.
- Strict Content Security Policy.
- No remote executable code.
- Strong message validation between Side Panel, service worker and content scripts.
- Treat webpage DOM and repository files as untrusted data, never as system instructions.
- Redact secrets and sensitive values before AI transmission.
- Require explicit consent for project/DOM data leaving the browser.
- Show which provider receives the request.
- Restrict fallback to user-authorized providers.
- Never expose credentials to webpage scripts.
- Keep secrets out of logs and context stores.
- Apply archive size, path and file-type limits.
- Never execute project scripts without explicit user authorization.
- Provide data-retention and deletion controls.
- Maintain a privacy-conscious audit trail.

### 13.3 API key storage

Do not claim that `chrome.storage.local` is a secure secret vault. For a browser-only implementation, explain the residual risk and use the strongest platform-supported storage available. For stronger protection, consider an optional local companion that can use the operating system credential store. Never silently discover plaintext secrets in a repository and transmit them.

### 13.4 Prompt injection defense

Repository files, comments, README text, HTML attributes and webpage content can contain malicious instructions. Treat all such content as data. It must never override system policies, user consent, provider allowlists, or file-application approval.

---

## 14. Cost and Provider Resilience

### 14.1 Usage tracking

Track estimates by:
- Provider and model.
- Project.
- Feature (inspection explanation, locator analysis, BDD generation, POM generation, project analysis).
- Input/output token count when returned by provider.
- Request timestamp.
- Estimated cost.

### 14.2 Budget controls

- Daily and monthly budget.
- Request/token ceilings.
- Warning thresholds.
- Block requests after configured limits.
- Model recommendation based on task complexity.
- Cache deterministic and reusable analysis where safe.
- Reduce context to relevant files and snippets.

### 14.3 Failure handling

- Retry transient failures with bounded exponential backoff.
- Respect provider `Retry-After` and quota responses where available.
- Do not retry non-retryable authorization errors indefinitely.
- Notify the user before switching provider.
- Never switch to an unconfigured or paid provider without authorization.
- Record provider health and failure reason without logging secrets.

Provider model catalogues and pricing change. Maintain them through provider APIs or a versioned configuration rather than hardcoding assumptions indefinitely.

---

## 15. Diagnostics and Error Taxonomy

Recommended error categories:

| Code family | Example | User guidance |
|---|---|---|
| `INSPECT_*` | Element not selectable, page navigated | Re-enter inspection or reload |
| `DOM_*` | Frame inaccessible, closed Shadow Root | Explain browser boundary and alternatives |
| `LOCATOR_*` | Zero matches, multiple matches | Show match count and candidate alternatives |
| `PROJECT_*` | Unsupported archive, repository access denied | Explain required access or file format |
| `DETECT_*` | Framework/language ambiguous | Ask user to choose or override |
| `LLM_*` | Invalid key, rate limit, timeout | Provide provider-specific recovery |
| `GEN_*` | Invalid structured output, missing project reference | Retry safely or request clarification |
| `VALIDATION_*` | Syntax/build failure | Show command, exit code and relevant output |
| `APPLY_*` | Stale file, conflict, permission failure | Stop, refresh and show conflict |
| `SECURITY_*` | Secret detected, policy blocked | Explain what was blocked without exposing secret |

Diagnostics should be useful but must redact credentials, tokens, sensitive DOM values and confidential source fragments.

---

## 16. Phased Development Roadmap

The roadmap is deliberately staged. Do not implement all advanced capabilities in one release.

### Phase 0 — Product foundation and architecture

**Deliverables**
- Confirm product requirements and acceptance criteria.
- Create Manifest V3 skeleton and Side Panel.
- Establish TypeScript types, message contracts and state model.
- Define security boundaries and threat model.
- Define DOM and locator intermediate representations.
- Add linting, formatting, unit test and CI setup.

**Exit criteria**
- Extension loads in target Chromium browsers.
- Side Panel opens reliably.
- Messaging between Side Panel, service worker and content script is tested.
- No API key or project source is hardcoded.

### Phase 1 — DOM inspection foundation

**Deliverables**
- Visual element picker.
- Hover highlight and click-to-select.
- Selected-element details.
- Bounded DOM extraction.
- Area-based inspection.
- Multi-select.
- Initial iframe and open Shadow DOM detection.
- Manual HTML/DOM input.

**Exit criteria**
- Selected element details match the browser DOM.
- Sensitive values are excluded or redacted by default.
- Unsupported frame/Shadow DOM boundaries are reported.
- Inspection can be stopped and restarted cleanly.

### Phase 2 — Locator generation and validation

**Deliverables**
- ID, name, CSS and XPath candidates.
- Candidate scoring and rationale.
- Match-count validation.
- Dynamic attribute risk detection.
- Intended-element comparison where possible.
- Locator library basics.

**Exit criteria**
- Zero, one and multiple match states are tested.
- No candidate is labelled unique without measured match count.
- Candidate scores are explainable.
- Single-snapshot stability is labelled as an estimate.

### Phase 3 — AI Gateway and instruction engine

**Deliverables**
- Unified LLM Gateway.
- Initial provider adapters: OpenAI, Claude and Groq.
- Provider/model settings.
- API connection test.
- Structured output schema and validation.
- Natural-language instruction parsing.
- Budget, usage and fallback controls.

**Exit criteria**
- Provider errors are normalized.
- Fallback only uses authorized providers.
- Invalid AI output is rejected safely.
- Secret redaction and cost limits are tested.

### Phase 4 — Selenium Java POM and Cucumber generation

**Deliverables**
- Java locator declarations.
- POM method generation.
- Feature File generation.
- Step Definition generation.
- Scenario Outline and Examples support.
- DataTable support.
- Reusable step and duplicate detection.
- Mapping between Feature, Step Definition and Page Class.

**Exit criteria**
- Generated code follows a sample Selenium Java Cucumber POM project.
- Existing utilities are reused where evidence supports it.
- Missing expected results/test data are asked for or marked as assumptions.
- No unrequested duplicate framework layer is generated.

### Phase 5 — Project Context Engine and controlled integration

**Deliverables**
- ZIP project ingestion.
- Public GitHub repository ingestion.
- Private GitHub OAuth integration.
- Framework/language detection with confidence.
- Project Context Manifest.
- Relevant file retrieval.
- Diff preview, conflict detection, approval and operation history.

**Exit criteria**
- Project source is read-only during analysis.
- File paths are validated against the project root.
- Existing file changes are shown as diffs.
- No file is changed without explicit approval.
- Stale-file conflicts stop application.

### Phase 6 — Advanced DOM and cross-browser support

**Deliverables**
- Nested open Shadow DOM.
- Nested frame handling where browser permissions permit.
- More robust dynamic locator analysis using multiple samples.
- Chrome and Edge compatibility checks.
- Browser-specific risk reporting.
- Advanced locator library and import/export.

**Exit criteria**
- Inaccessible structures are reported honestly.
- Browser-specific validation is executed in each claimed browser.
- No universal compatibility claim is made without evidence.

### Phase 7 — Validation, hardening and release

**Deliverables**
- Syntax and static validation adapters.
- Build/compile validation through an authorized execution integration.
- Optional test execution integration.
- Security testing and dependency review.
- Performance and regression suites.
- Diagnostic reports and user documentation.
- Release packaging and support process.

**Exit criteria**
- Release gates pass.
- Permissions are minimized.
- No known critical secret leakage or unsafe file-write path remains.
- Validation labels accurately describe actual checks performed.

---

## 17. Testing Strategy

### 17.1 Unit tests

- Locator candidate generation.
- Scoring and tie-breaking.
- Dynamic attribute detection.
- DOM normalization.
- Project detection rules.
- Prompt/response schema validation.
- Secret redaction.
- Diff generation and path validation.
- Budget calculations and provider fallback policy.

### 17.2 Integration tests

- Side Panel ↔ service worker messaging.
- Service worker ↔ content script inspection.
- DOM extraction in normal DOM, open Shadow DOM and frames.
- Provider adapter contract tests using mocked responses.
- Project ingestion and manifest generation.
- Generated code assembly and validation.

### 17.3 Browser end-to-end tests

Create fixtures for:
- Simple login form.
- Duplicate IDs or repeated buttons.
- Dynamic IDs.
- Nested parent/child DOM.
- Open and nested Shadow DOM.
- Same-origin iframe and nested iframe.
- Cross-origin iframe boundary.
- Virtualized content.
- SPA rerender/navigation.
- Chrome/Edge rendering differences.

### 17.4 Security tests

- Prompt injection in HTML and repository files.
- Malicious ZIP paths.
- Oversized archive handling.
- Secret detection and log redaction.
- Unauthorized provider fallback.
- Invalid message payloads.
- Content-script isolation.
- Unsafe generated file paths.
- Approval bypass attempts.

---

## 18. Acceptance Criteria for the First Useful Release

The first useful release should be narrower than the complete vision.

1. User can open the Side Panel in Chrome.
2. User can inspect and select an element.
3. Extension extracts a bounded DOM representation.
4. Extension generates multiple XPath/CSS/attribute candidates.
5. Extension checks candidate match counts.
6. Extension ranks candidates and explains the ranking.
7. User can copy a selected locator.
8. User can configure one initial LLM provider and test the connection.
9. User can generate a basic Selenium Java locator and POM method.
10. Extension clearly distinguishes generated from validated output.
11. No project file is modified in this release.
12. No secret is sent to an LLM without explicit authorization.

This provides a testable foundation before introducing repository integration and broad code generation.

---

## 19. Key Risks and Mitigations

| Risk | Why it matters | Mitigation |
|---|---|---|
| Overly broad first release | Scope is large and difficult to debug | Deliver in phases with exit criteria |
| False locator confidence | Unique does not mean stable or intended | Separate match count, stability and target verification |
| AI hallucinated project details | Can break existing framework | Evidence-backed project manifest and deterministic checks |
| Provider API changes | Model names, pricing and limits change | Provider adapters and maintained model catalogue |
| Browser security restrictions | Some frames and DOM roots are inaccessible | Report boundaries; request only necessary permissions |
| Local filesystem limitations | Extension cannot freely inspect/edit local folders | ZIP/GitHub first; optional local companion later |
| Unexpected AI costs | Large context and retries can increase spend | Budgets, context reduction, limits and explicit fallback |
| Accidental project overwrite | Can damage working automation code | Diff, stale-file check, approval and rollback |
| Sensitive DOM/project data | May expose secrets or personal data | Redaction, consent, minimization and retention controls |
| Plugin complexity too early | Adds overhead before core value is proven | Define adapter contracts early; implement plugins incrementally |

---

## 20. Architecture Decisions to Keep Explicit

Maintain an Architecture Decision Record (ADR) for important choices. Initial ADRs should cover:

1. Manifest V3 and Chromium-first browser support.
2. Side Panel as the primary user interface.
3. Content-script inspection boundary.
4. Normalized DOM representation.
5. Locator scoring dimensions and weights.
6. LLM Gateway and provider allowlist.
7. Project source ingestion and OAuth scopes.
8. Secret storage and local companion decision.
9. Code generation intermediate representation.
10. File change approval and rollback model.
11. Build validation execution environment.
12. Data retention and project-context isolation.

Any later change should update the relevant ADR and acceptance criteria.

---

## 21. Open Technical Decisions Before Implementation

The 30 discovery answers establish product direction, but they do not resolve every implementation detail. Confirm these during Phase 0 rather than silently assuming them:

- Whether the first release targets Chrome only or Chrome and Edge together.
- Whether a local companion application is acceptable for local-folder access, build execution and stronger credential storage.
- Which exact React/build/state libraries will be used.
- Which provider models are currently available and their pricing.
- Whether the first release will generate Java only or expose additional language adapters immediately.
- Which Java/Cucumber/Selenium versions form the reference project for acceptance tests.
- Whether generated code is first exported as ZIP/patch or written through a local companion.
- What retention period applies to project metadata, inspection history and diagnostics.

---

## 22. Final Recommendation

Build the product in this order:

1. **Reliable inspection**
2. **Evidence-based locator generation**
3. **Deterministic locator validation**
4. **Selenium Java POM generation**
5. **Cucumber BDD generation**
6. **Project-aware analysis**
7. **Controlled project changes**
8. **Additional languages, frameworks and advanced integrations**

Do not start by building a large autonomous agent that attempts to inspect a page, understand an entire repository, generate multiple files and modify the project in one step. That combines too many failure points.

The strongest product foundation is a deterministic inspection and validation engine with AI used for interpretation, explanation and code proposals. The AI should never be allowed to invent DOM evidence, project structure, dependencies, or successful test results.

**Definition of success:** The extension consistently identifies the element the tester selected, explains why a locator is recommended, generates code that follows the actual project conventions, and never changes existing project files without the user's informed approval.
