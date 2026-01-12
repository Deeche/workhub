'use client';

import { useCallback, useState } from 'react';
import { apiGet, ApiError } from '@/lib/api';
import { formatJst, toJstIso } from '@/lib/format';

interface OpsLogItem {
  log_id: string;
  created_at: string;
  component: string;
  action: string;
  result: string;
  message: string;
}

export default function OpsLogPage() {
  const [component, setComponent] = useState('');
  const [result, setResult] = useState('');
  const [workId, setWorkId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [items, setItems] = useState<OpsLogItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const fetchLogs = useCallback(async () => {
    setError(null);
    const params = new URLSearchParams();
    if (component) params.set('component', component);
    if (result) params.set('result', result);
    if (workId) params.set('work_id', workId);
    if (from) {
      const iso = toJstIso(from.replace('T', ' '));
      if (iso) params.set('from', iso);
    }
    if (to) {
      const iso = toJstIso(to.replace('T', ' '));
      if (iso) params.set('to', iso);
    }
    params.set('limit', '50');

    try {
      const response = await apiGet<{ items: OpsLogItem[] }>(`/ops-log?${params.toString()}`);
      setItems(response.items || []);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  }, [component, result, workId, from, to]);

  return (
    <div>
      <div className="page-title">
        <h1>OpsLog</h1>
        <span>監査ログの検索</span>
      </div>

      <div className="card">
        <div className="grid two">
          <div>
            <div className="label">Component</div>
            <input className="input" value={component} onChange={(event) => setComponent(event.target.value)} placeholder="intake_gateway" />
          </div>
          <div>
            <div className="label">Result</div>
            <select className="select" value={result} onChange={(event) => setResult(event.target.value)}>
              <option value="">すべて</option>
              <option value="OK">OK</option>
              <option value="ERROR">ERROR</option>
              <option value="SKIP">SKIP</option>
            </select>
          </div>
          <div>
            <div className="label">Work ID</div>
            <input className="input" value={workId} onChange={(event) => setWorkId(event.target.value)} placeholder="uuid" />
          </div>
          <div>
            <div className="label">From (JST)</div>
            <input className="input" value={from} onChange={(event) => setFrom(event.target.value)} placeholder="YYYY-MM-DD HH:MM" />
          </div>
          <div>
            <div className="label">To (JST)</div>
            <input className="input" value={to} onChange={(event) => setTo(event.target.value)} placeholder="YYYY-MM-DD HH:MM" />
          </div>
        </div>

        <div className="toolbar">
          <button className="button" type="button" onClick={fetchLogs}>
            検索
          </button>
          {error && <div className="error">{error}</div>}
        </div>

        <table className="table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Component</th>
              <th>Action</th>
              <th>Result</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.log_id}>
                <td>{formatJst(item.created_at)}</td>
                <td>{item.component}</td>
                <td>{item.action}</td>
                <td>{item.result}</td>
                <td>{item.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
