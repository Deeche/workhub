'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiGet, ApiError } from '@/lib/api';
import { formatJst, isOverdue } from '@/lib/format';

const STATUS_OPTIONS = ['NEW', 'TRIAGED', 'IN_PROGRESS', 'WAITING', 'DONE', 'CANCELED'];

interface WorkItem {
  work_id: string;
  status: string;
  customer_name: string;
  summary: string;
  owner: string;
  due_at?: string | null;
  updated_at?: string;
  source_channel: string;
}

interface WorkListResponse {
  items: WorkItem[];
  total: number;
}

export default function WorkListPage() {
  const [statusFilters, setStatusFilters] = useState<string[]>([
    'NEW',
    'TRIAGED',
    'IN_PROGRESS',
    'WAITING',
  ]);
  const [owner, setOwner] = useState('');
  const [overdue, setOverdue] = useState(false);
  const [query, setQuery] = useState('');
  const [orderBy, setOrderBy] = useState<'updated_at' | 'due_at'>('updated_at');
  const [orderDir, setOrderDir] = useState<'asc' | 'desc'>('desc');
  const [limit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<WorkItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(statusFilters), [statusFilters]);

  const fetchItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilters.length === 1) {
        params.set('status', statusFilters[0]);
      }
      if (owner) params.set('owner', owner);
      if (overdue) params.set('overdue', 'true');
      if (query) params.set('q', query);
      params.set('order_by', orderBy);
      params.set('order', orderDir);
      params.set('limit', String(limit));
      params.set('offset', String(offset));

      const response = await apiGet<WorkListResponse>(`/work-items?${params.toString()}`);
      let filtered = response.items;
      if (statusFilters.length > 1) {
        filtered = response.items.filter((item) => selectedSet.has(item.status));
      }
      setItems(filtered);
      setTotal(statusFilters.length > 1 ? filtered.length : response.total);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    } finally {
      setLoading(false);
    }
  }, [statusFilters, owner, overdue, query, orderBy, orderDir, limit, offset, selectedSet]);

  useEffect(() => {
    fetchItems();
    const timer = setInterval(fetchItems, 60000);
    return () => clearInterval(timer);
  }, [fetchItems]);

  const toggleStatus = (status: string) => {
    setOffset(0);
    setStatusFilters((prev) => {
      if (prev.includes(status)) {
        return prev.filter((item) => item !== status);
      }
      return [...prev, status];
    });
  };

  const nextPage = () => setOffset((prev) => prev + limit);
  const prevPage = () => setOffset((prev) => Math.max(0, prev - limit));

  return (
    <div>
      <div className="page-title">
        <h1>Work一覧</h1>
        <span>トリアージと進捗を俯瞰する</span>
      </div>

      <div className="card">
        <div className="grid two">
          <div>
            <div className="label">Status</div>
            <div className="toolbar">
              {STATUS_OPTIONS.map((status) => (
                <button
                  key={status}
                  type="button"
                  className={`tab ${selectedSet.has(status) ? 'active' : ''}`}
                  onClick={() => toggleStatus(status)}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label">Owner</div>
            <input
              className="input"
              value={owner}
              onChange={(event) => setOwner(event.target.value)}
              placeholder="owner@example.com"
            />
          </div>
          <div>
            <div className="label">Search</div>
            <input
              className="input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="customer / summary / next_action"
            />
          </div>
          <div>
            <div className="label">Overdue</div>
            <select className="select" value={overdue ? 'true' : 'false'} onChange={(event) => setOverdue(event.target.value === 'true')}>
              <option value="false">すべて</option>
              <option value="true">期限超過のみ</option>
            </select>
          </div>
          <div>
            <div className="label">Sort</div>
            <div className="toolbar">
              <select className="select" value={orderBy} onChange={(event) => setOrderBy(event.target.value as 'updated_at' | 'due_at')}>
                <option value="updated_at">updated_at</option>
                <option value="due_at">due_at</option>
              </select>
              <select className="select" value={orderDir} onChange={(event) => setOrderDir(event.target.value as 'asc' | 'desc')}>
                <option value="desc">desc</option>
                <option value="asc">asc</option>
              </select>
            </div>
          </div>
        </div>

        <div className="toolbar">
          <button className="button" type="button" onClick={fetchItems} disabled={loading}>
            {loading ? '読込中...' : '更新'}
          </button>
          <div className="notice">全{total}件</div>
          {error && <div className="error">{error}</div>}
        </div>

        <table className="table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Overdue</th>
              <th>Customer</th>
              <th>Summary</th>
              <th>Owner</th>
              <th>Due</th>
              <th>Updated</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.work_id}>
                <td>
                  <span className="badge ok">{item.status}</span>
                </td>
                <td>{isOverdue(item.status, item.due_at ?? undefined) ? <span className="badge warn">Overdue</span> : '-'}</td>
                <td>{item.customer_name || '-'}</td>
                <td>
                  <Link href={`/work/${item.work_id}`}>
                    {item.summary || '(no summary)'}
                  </Link>
                </td>
                <td>{item.owner || '-'}</td>
                <td>{formatJst(item.due_at ?? undefined)}</td>
                <td>{formatJst(item.updated_at)}</td>
                <td>{item.source_channel}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="toolbar">
          <button className="button secondary" type="button" onClick={prevPage} disabled={offset === 0}>
            Prev
          </button>
          <button className="button secondary" type="button" onClick={nextPage}>
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
