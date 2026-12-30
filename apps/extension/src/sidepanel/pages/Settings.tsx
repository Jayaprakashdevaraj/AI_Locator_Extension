import { CompanionPairing } from '../components/CompanionPairing';
import { DefaultsForm } from '../components/DefaultsForm';
import { LlmSettingsForm } from '../components/LlmSettingsForm';
import { ProviderKeys } from '../components/ProviderKeys';
import { UsagePanel } from '../components/UsagePanel';

export function Settings(): React.JSX.Element {
  return (
    <div className="page">
      <CompanionPairing />
      <ProviderKeys />
      <LlmSettingsForm />
      <UsagePanel />
      <DefaultsForm />
    </div>
  );
}
