import { CompanionPairing } from '../components/CompanionPairing';
import { DefaultsForm } from '../components/DefaultsForm';

export function Settings(): React.JSX.Element {
  return (
    <div className="page">
      <CompanionPairing />
      <DefaultsForm />
      <section className="card">
        <h2>LLM provider</h2>
        <p className="muted small">Provider, model and API-key setup arrive in Phase 3.</p>
      </section>
    </div>
  );
}
