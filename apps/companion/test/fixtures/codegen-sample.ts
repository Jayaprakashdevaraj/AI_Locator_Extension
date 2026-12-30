import type { CodegenPlan, InspectedElement } from '@ai-locator/shared';

/** A realistic login plan used by golden-file, compile and Postman tests. */
export function el(overrides: Partial<InspectedElement> & { elementId: string }): InspectedElement {
  return {
    captureId: '11111111-1111-4111-8111-111111111111',
    source: 'live-page',
    tagName: 'input',
    nthOfType: 1,
    attributes: {},
    parentPath: [],
    siblingSummary: [],
    framePath: [],
    shadowPath: [],
    hostsOpenShadowRoot: false,
    warnings: [],
    redactions: [],
    capturedAt: '2026-12-30T10:00:00.000Z',
    ...overrides,
  };
}

export const SAMPLE_ELEMENTS = [
  el({
    elementId: 'aaaaaaaa-0000-4000-8000-000000000001',
    tagName: 'input',
    inputType: 'text',
    role: 'textbox',
    accessibleName: 'Username',
    attributes: { id: 'username', name: 'username' },
  }),
  el({
    elementId: 'aaaaaaaa-0000-4000-8000-000000000002',
    tagName: 'input',
    inputType: 'password',
    role: 'textbox',
    accessibleName: 'Password',
    attributes: { id: 'password', type: 'password' },
  }),
  el({
    elementId: 'aaaaaaaa-0000-4000-8000-000000000003',
    tagName: 'button',
    role: 'button',
    accessibleName: 'Log in',
    visibleText: 'Log in',
    attributes: { 'data-testid': 'login-submit', type: 'submit' },
  }),
  el({
    elementId: 'aaaaaaaa-0000-4000-8000-000000000004',
    tagName: 'div',
    role: 'alert',
    visibleText: 'Invalid credentials',
    attributes: { class: 'error' },
  }),
];

export const SAMPLE_LOCATORS = [
  { strategy: 'id', expression: 'username' },
  { strategy: 'id', expression: 'password' },
  { strategy: 'css', expression: '[data-testid="login-submit"]' },
  { strategy: 'css', expression: 'div.error[role="alert"]' },
] as const;

export const SAMPLE_PLAN: CodegenPlan = {
  featureName: 'User login',
  featureDescription: 'As a registered user I want to log in',
  featureTags: ['@login'],
  background: [{ keyword: 'Given', text: 'the user is on the login page', dataTable: null }],
  scenarios: [
    {
      name: 'Login attempts',
      tags: ['@smoke'],
      kind: 'outline',
      steps: [
        { keyword: 'When', text: 'the user enters username "<username>"', dataTable: null },
        { keyword: 'And', text: 'the user enters password "<password>"', dataTable: null },
        { keyword: 'And', text: 'the user clicks log in', dataTable: null },
        { keyword: 'Then', text: 'the error message is "<message>"', dataTable: null },
      ],
      examples: {
        headers: ['username', 'password', 'message'],
        rows: [
          ['alice', 'TODO', 'Invalid credentials'],
          ['bob|x', 'TODO', 'Say "hi" \\ there'],
        ],
      },
    },
    {
      name: 'Fill the form from a table',
      tags: [],
      kind: 'scenario',
      steps: [
        {
          keyword: 'When',
          text: 'the user fills the login form',
          dataTable: [
            ['username', 'password'],
            ['carol', 'TODO'],
          ],
        },
        { keyword: 'Then', text: 'the error message is shown', dataTable: null },
      ],
      examples: null,
    },
  ],
  pageClassName: 'LoginPage',
  pageMethods: [
    {
      name: 'open',
      action: 'navigate',
      elementRef: null,
      parameterName: 'url',
      description: 'Open the login page',
    },
    {
      name: 'enterUsername',
      action: 'type',
      elementRef: 'E1',
      parameterName: 'username',
      description: 'Type the username',
    },
    {
      name: 'enterPassword',
      action: 'type',
      elementRef: 'E2',
      parameterName: 'password',
      description: 'Type the password',
    },
    {
      name: 'clickLogIn',
      action: 'click',
      elementRef: 'E3',
      parameterName: null,
      description: 'Submit the form',
    },
    {
      name: 'getErrorMessage',
      action: 'get-text',
      elementRef: 'E4',
      parameterName: null,
      description: 'Read the error',
    },
    {
      name: 'isErrorDisplayed',
      action: 'is-displayed',
      elementRef: 'E4',
      parameterName: null,
      description: 'Error visible?',
    },
  ],
  stepDefinitions: [
    {
      keyword: 'Given',
      pattern: 'the user is on the login page',
      methodName: 'theUserIsOnTheLoginPage',
      pageMethod: null,
      argIndex: null,
      assertion: null,
      dataTable: null,
    },
    {
      keyword: 'When',
      pattern: 'the user enters username {string}',
      methodName: 'theUserEntersUsername',
      pageMethod: 'enterUsername',
      argIndex: 0,
      assertion: null,
      dataTable: null,
    },
    {
      keyword: 'When',
      pattern: 'the user enters password {string}',
      methodName: 'theUserEntersPassword',
      pageMethod: 'enterPassword',
      argIndex: 0,
      assertion: null,
      dataTable: null,
    },
    {
      keyword: 'When',
      pattern: 'the user clicks log in',
      methodName: 'theUserClicksLogIn',
      pageMethod: 'clickLogIn',
      argIndex: null,
      assertion: null,
      dataTable: null,
    },
    {
      keyword: 'Then',
      pattern: 'the error message is {string}',
      methodName: 'theErrorMessageIs',
      pageMethod: 'getErrorMessage',
      argIndex: null,
      assertion: { kind: 'equals', expectedArgIndex: 0 },
      dataTable: null,
    },
    {
      keyword: 'Then',
      pattern: 'the error message is shown',
      methodName: 'theErrorMessageIsShown',
      pageMethod: 'isErrorDisplayed',
      argIndex: null,
      assertion: { kind: 'is-true', expectedArgIndex: null },
      dataTable: null,
    },
    {
      keyword: 'When',
      pattern: 'the user fills the login form',
      methodName: 'theUserFillsTheLoginForm',
      pageMethod: null,
      argIndex: null,
      assertion: null,
      dataTable: {
        mappings: [
          { column: 'username', pageMethod: 'enterUsername' },
          { column: 'password', pageMethod: 'enterPassword' },
        ],
      },
    },
  ],
  assumptions: ['Passwords are not provided; Examples use TODO.'],
  clarifications: ['What is the login page URL?'],
};
