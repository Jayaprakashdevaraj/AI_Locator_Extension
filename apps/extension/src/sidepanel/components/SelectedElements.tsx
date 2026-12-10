import type { InspectionApi } from '../state/useInspection';
import { ElementCard } from './ElementCard';

export function SelectedElements({ api }: { api: InspectionApi }): React.JSX.Element {
  return (
    <section className="card" aria-labelledby="selected-heading">
      <h2 id="selected-heading">Selected elements ({api.items.length})</h2>
      {api.items.length === 0 ? (
        <p className="muted">Nothing selected yet. Click Inspect, or paste HTML below.</p>
      ) : (
        <ul className="element-list">
          {api.items.map((item) => (
            <ElementCard
              key={item.element.captureId}
              element={item.element}
              synced={item.elementId !== undefined}
              onRemove={() => {
                api.removeItem(item.element.captureId);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
