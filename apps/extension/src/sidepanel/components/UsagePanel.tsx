import { useState } from 'react';
import { UsageResponseSchema, type UsageResponse } from '@ai-locator/shared';
import { apiRequest } from '../lib/companion-client';
import { useHasToken } from '../lib/token-store';
import { StatusLine, type Status } from './StatusLine';

const usd = (n: number): string => `$${n.toFixed(4)}`;

export function UsagePanel(): React.JSX.Element {
  const hasToken = useHasToken();
  const [period, setPeriod] = useState<'day' | 'month' | 'all'>('month');
  const [data, setData] = useState<UsageResponse | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const load = async (p = period): Promise<void> => {
    setStatus({ kind: 'busy' });
    const res = await apiRequest(`/llm/usage?period=${p}`, UsageResponseSchema);
    if (!res.ok || !res.data) {
      setStatus({
        kind: 'error',
        code: res.ok ? 'COMPANION_INVALID_RESPONSE' : res.code,
        text: res.ok ? 'Empty response' : res.message,
      });
      return;
    }
    setData(res.data);
    setStatus({ kind: 'idle' });
  };

  const clear = async (): Promise<void> => {
    if (!window.confirm('Delete the AI usage history? Budgets restart from zero.')) return;
    const res = await apiRequest('/llm/usage', null, { method: 'DELETE' });
    if (!res.ok) {
      setStatus({ kind: 'error', code: res.code, text: res.message });
      return;
    }
    await load();
  };

  return (
    <section className="card" aria-labelledby="usage-heading">
      <h2 id="usage-heading">AI usage &amp; cost</h2>
      {!hasToken ? (
        <p className="muted small">Pair the companion to see usage.</p>
      ) : (
        <>
          <div className="row">
            <select
              aria-label="Period"
              value={period}
              onChange={(e) => {
                const p = e.target.value as typeof period;
                setPeriod(p);
                void load(p);
              }}
            >
              <option value="day">Today</option>
              <option value="month">This month</option>
              <option value="all">All kept history</option>
            </select>
            <button type="button" onClick={() => void load()}>
              {data ? 'Refresh' : 'Load usage'}
            </button>
            {data && (
              <button type="button" onClick={() => void clear()}>
                Clear history
              </button>
            )}
          </div>
          {data && (
            <div className="details">
              <p className="small">
                {data.totals.requests} provider calls ({data.totals.errors} failed),{' '}
                {data.totals.inputTokens + data.totals.outputTokens} tokens,{' '}
                <strong>{usd(data.totals.costUsd)}</strong> (estimated from catalogue prices).
              </p>
              <p className="small muted">
                Today {usd(data.budget.spentTodayUsd)}
                {data.budget.budget.dailyUsd !== null
                  ? ` of $${data.budget.budget.dailyUsd}`
                  : ''}{' '}
                · month {usd(data.budget.spentThisMonthUsd)}
                {data.budget.budget.monthlyUsd !== null
                  ? ` of $${data.budget.budget.monthlyUsd}`
                  : ''}{' '}
                · {data.budget.requestsToday} calls today
              </p>
              {data.budget.warnings.map((w) => (
                <p key={w} className="status status-error small">
                  {w}
                </p>
              ))}
              {data.byModel.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Calls</th>
                      <th>Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byModel.map((b) => (
                      <tr key={b.key}>
                        <td>{b.key}</td>
                        <td>{b.requests}</td>
                        <td>{usd(b.costUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </>
      )}
      <StatusLine status={status} />
    </section>
  );
}
