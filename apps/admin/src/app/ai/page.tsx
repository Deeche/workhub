'use client';

import { useState } from 'react';
import { apiPost, ApiError } from '@/lib/api';

const TYPES = ['summary', 'next_action', 'reply_draft', 'classification'];

export default function AiPage() {
  const [workId, setWorkId] = useState('');
  const [types, setTypes] = useState<string[]>(['summary', 'next_action']);
  const [force, setForce] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggleType = (type: string) => {
    setTypes((prev) => (prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type]));
  };

  const handleRun = async () => {
    setError(null);
    setResult(null);
    try {
      const response = await apiPost<{ result: string; work_id: string; message?: string }>('/ai/run', {
        work_id: workId,
        types,
        force,
      });
      setResult(`${response.result} ${response.work_id}`);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  return (
    <div>
      <div className="page-title">
        <h1>AI再実行</h1>
        <span>AIの手動再生成</span>
      </div>

      <div className="card">
        <div className="grid two">
          <div>
            <div className="label">Work ID</div>
            <input className="input" value={workId} onChange={(event) => setWorkId(event.target.value)} placeholder="uuid" />
          </div>
          <div>
            <div className="label">Types</div>
            <div className="toolbar">
              {TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  className={`tab ${types.includes(type) ? 'active' : ''}`}
                  onClick={() => toggleType(type)}
                >
                  {type}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label">Force</div>
            <label className="notice">
              <input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} />
              強制実行
            </label>
          </div>
        </div>

        <div className="toolbar">
          <button className="button" type="button" onClick={handleRun} disabled={!workId}>
            Run
          </button>
          {result && <div className="notice">{result}</div>}
          {error && <div className="error">{error}</div>}
        </div>
      </div>
    </div>
  );
}
