'use client';

import { useState } from 'react';
import { apiPost, ApiError } from '@/lib/api';

export default function JobsPage() {
  const [forceDaily, setForceDaily] = useState(false);
  const [forceWeekly, setForceWeekly] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runJob = async (path: string, force: boolean) => {
    setError(null);
    setResult(null);
    try {
      const response = await apiPost<{ result: string; message?: string }>(path, { force });
      setResult(`${path}: ${response.result} ${response.message || ''}`.trim());
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  return (
    <div>
      <div className="page-title">
        <h1>ジョブ実行</h1>
        <span>日次・週次の手動実行</span>
      </div>

      <div className="card">
        <div className="grid two">
          <div>
            <div className="label">Daily Overdue</div>
            <div className="toolbar">
              <button className="button" type="button" onClick={() => runJob('/jobs/daily-overdue', forceDaily)}>
                Run
              </button>
              <label className="notice">
                <input type="checkbox" checked={forceDaily} onChange={(event) => setForceDaily(event.target.checked)} />
                Force
              </label>
            </div>
          </div>
          <div>
            <div className="label">Weekly Digest</div>
            <div className="toolbar">
              <button className="button" type="button" onClick={() => runJob('/jobs/weekly-digest', forceWeekly)}>
                Run
              </button>
              <label className="notice">
                <input type="checkbox" checked={forceWeekly} onChange={(event) => setForceWeekly(event.target.checked)} />
                Force
              </label>
            </div>
          </div>
        </div>

        {result && <div className="notice">{result}</div>}
        {error && <div className="error">{error}</div>}
      </div>
    </div>
  );
}
