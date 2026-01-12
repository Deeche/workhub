'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPut, ApiError } from '@/lib/api';

interface ConfigItem {
  key: string;
  value: string;
}

const READ_ONLY_KEYS = new Set(['timezone', 'auto_send_enabled']);

export default function ConfigPage() {
  const [items, setItems] = useState<ConfigItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiGet<{ items: ConfigItem[] }>('/config');
      setItems(response.items || []);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  const handleSave = async () => {
    setError(null);
    setMessage(null);
    const payload: Record<string, string> = {};
    for (const item of items) {
      if (!READ_ONLY_KEYS.has(item.key)) {
        payload[item.key] = item.value;
      }
    }
    try {
      await apiPut('/config', payload);
      setMessage('保存しました');
      await fetchConfig();
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  return (
    <div>
      <div className="page-title">
        <h1>Config</h1>
        <span>運用ルールの管理</span>
      </div>

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Key</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={item.key}>
                <td>{item.key}</td>
                <td>
                  <input
                    className="input"
                    value={item.value}
                    onChange={(event) => {
                      const next = [...items];
                      next[index] = { ...item, value: event.target.value };
                      setItems(next);
                    }}
                    disabled={READ_ONLY_KEYS.has(item.key)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="toolbar">
          <button className="button" type="button" onClick={handleSave} disabled={loading}>
            保存
          </button>
          <button className="button secondary" type="button" onClick={fetchConfig}>
            再読み込み
          </button>
          {message && <div className="notice">{message}</div>}
          {error && <div className="error">{error}</div>}
        </div>
      </div>
    </div>
  );
}
