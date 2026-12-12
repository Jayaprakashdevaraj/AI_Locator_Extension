import { useState, type KeyboardEvent } from 'react';
import { CodeGenerator } from './pages/CodeGenerator';
import { Library } from './pages/Library';
import { Settings } from './pages/Settings';

const TABS = [
  { id: 'generator', label: 'Code Generator' },
  { id: 'library', label: 'Library' },
  { id: 'settings', label: 'Settings' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function App(): React.JSX.Element {
  const [active, setActive] = useState<TabId>('generator');

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const index = TABS.findIndex((t) => t.id === active);
    const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
    const tab = TABS[next];
    if (tab) {
      setActive(tab.id);
      document.getElementById(`tab-${tab.id}`)?.focus();
    }
  };

  return (
    <div className="app">
      <header className="app-header">
        <h1>AI Locator Generator</h1>
      </header>
      <div className="tabs" role="tablist" aria-label="Main sections" onKeyDown={onKeyDown}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            id={`tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            aria-controls={`panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            className={active === tab.id ? 'tab tab-active' : 'tab'}
            onClick={() => {
              setActive(tab.id);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <main>
        {/* All panels stay mounted so selections survive tab switches. */}
        <div
          id="panel-generator"
          role="tabpanel"
          aria-labelledby="tab-generator"
          hidden={active !== 'generator'}
        >
          <CodeGenerator />
        </div>
        <div
          id="panel-library"
          role="tabpanel"
          aria-labelledby="tab-library"
          hidden={active !== 'library'}
        >
          <Library />
        </div>
        <div
          id="panel-settings"
          role="tabpanel"
          aria-labelledby="tab-settings"
          hidden={active !== 'settings'}
        >
          <Settings />
        </div>
      </main>
    </div>
  );
}
