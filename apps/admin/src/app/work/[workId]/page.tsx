'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { apiGet, apiPatch, apiPost, ApiError } from '@/lib/api';
import { formatJst, toInputDateTime, toJstIso } from '@/lib/format';

interface WorkItem {
  work_id: string;
  status: string;
  customer_name: string;
  summary: string;
  owner: string;
  due_at?: string | null;
  next_action: string;
  priority_hint: string;
  source_ref: string;
  closed_reason: string;
  updated_at: string;
  source_channel: string;
}

interface IntakeEvent {
  event_id: string;
  created_at: string;
  subject: string;
  from_address: string;
  payload_text: string;
}

interface Artifact {
  artifact_id: string;
  status: string;
  size_bytes: number;
  content_type: string;
  role?: string;
  created_at: string;
}

interface AiOutput {
  id: string;
  type: string;
  content: string;
  created_at: string;
}

interface OpsLog {
  log_id: string;
  created_at: string;
  component: string;
  action: string;
  result: string;
  message: string;
}

interface WorkDetailResponse {
  work: WorkItem;
  intake_events: IntakeEvent[];
  artifacts: Artifact[];
  ai_outputs: AiOutput[];
}

export default function WorkDetailPage() {
  const params = useParams();
  const workId = String(params.workId || '');

  const [work, setWork] = useState<WorkItem | null>(null);
  const [intakeEvents, setIntakeEvents] = useState<IntakeEvent[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [aiOutputs, setAiOutputs] = useState<AiOutput[]>([]);
  const [opsLogs, setOpsLogs] = useState<OpsLog[]>([]);
  const [tab, setTab] = useState<'intake' | 'artifacts' | 'ai' | 'ops'>('intake');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [form, setForm] = useState({
    status: '',
    owner: '',
    due_at: '',
    next_action: '',
    summary: '',
    closed_reason: '',
  });

  const fetchDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await apiGet<WorkDetailResponse>(`/work-items/${workId}`);
      setWork(detail.work);
      setIntakeEvents(detail.intake_events || []);
      setArtifacts(detail.artifacts || []);
      setAiOutputs(detail.ai_outputs || []);
      setForm({
        status: detail.work.status,
        owner: detail.work.owner || '',
        due_at: toInputDateTime(detail.work.due_at ?? undefined).replace('T', ' '),
        next_action: detail.work.next_action || '',
        summary: detail.work.summary || '',
        closed_reason: detail.work.closed_reason || '',
      });
      const ops = await apiGet<{ items: OpsLog[] }>(`/ops-log?work_id=${workId}&limit=20`);
      setOpsLogs(ops.items || []);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    } finally {
      setLoading(false);
    }
  }, [workId]);

  useEffect(() => {
    if (workId) {
      fetchDetail();
    }
  }, [workId, fetchDetail]);

  const hasChanges = useMemo(() => {
    if (!work) return false;
    return (
      form.status !== work.status ||
      form.owner !== (work.owner || '') ||
      form.due_at !== toInputDateTime(work.due_at ?? undefined).replace('T', ' ') ||
      form.next_action !== (work.next_action || '') ||
      form.summary !== (work.summary || '') ||
      form.closed_reason !== (work.closed_reason || '')
    );
  }, [form, work]);

  const handleSave = async () => {
    if (!work) return;
    setError(null);
    setSaveMessage(null);

    const dueAtIso = form.due_at ? toJstIso(form.due_at) : '';
    if (form.due_at && !dueAtIso) {
      setError('due_at は YYYY-MM-DD HH:MM で入力してください');
      return;
    }

    const payload: Record<string, unknown> = {
      expected_updated_at: work.updated_at,
    };

    if (form.status !== work.status) payload.status = form.status;
    if (form.owner !== (work.owner || '')) payload.owner = form.owner;
    if (form.due_at !== toInputDateTime(work.due_at ?? undefined).replace('T', ' ')) {
      if (!dueAtIso) {
        setError('due_at を削除することはできません');
        return;
      }
      payload.due_at = dueAtIso;
    }
    if (form.next_action !== (work.next_action || '')) payload.next_action = form.next_action;
    if (form.summary !== (work.summary || '')) payload.summary = form.summary;
    if (form.closed_reason !== (work.closed_reason || '')) payload.closed_reason = form.closed_reason;

    if (Object.keys(payload).length === 1) {
      setError('更新内容がありません');
      return;
    }

    try {
      const updated = await apiPatch<WorkItem>(`/work-items/${workId}`, payload);
      setWork(updated);
      setSaveMessage('更新しました');
      await fetchDetail();
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  const handleUpload = async (file: File) => {
    if (!work) return;
    setError(null);

    const allowed =
      file.type.startsWith('image/') ||
      ['application/pdf', 'text/plain', 'text/csv'].includes(file.type);
    if (!allowed) {
      setError('対応していないファイル形式です');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('ファイルサイズは25MBまでです');
      return;
    }

    try {
      const presign = await apiPost<{ artifact_id: string; upload_url: string; storage_key: string }>(
        '/artifacts/presign',
        {
          source: work.source_channel,
          content_type: file.type,
          filename: file.name,
        },
      );

      await fetch(presign.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });

      const hashBuffer = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const sha256 = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

      await apiPost(`/artifacts/${presign.artifact_id}/complete`, {
        size_bytes: file.size,
        sha256,
      });

      await apiPost(`/work-items/${workId}/artifacts`, {
        artifact_id: presign.artifact_id,
        role: 'evidence',
      });

      await fetchDetail();
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  const handleLinkExisting = async (artifactId: string) => {
    if (!artifactId) return;
    try {
      await apiPost(`/work-items/${workId}/artifacts`, { artifact_id: artifactId, role: 'evidence' });
      await fetchDetail();
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  const handleDownload = async (artifactId: string) => {
    try {
      const result = await apiGet<{ download_url: string }>(`/artifacts/${artifactId}/download`);
      window.open(result.download_url, '_blank');
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  if (!work) {
    return (
      <div className="card">
        {loading ? '読み込み中...' : error || 'Workが見つかりません'}
      </div>
    );
  }

  return (
    <div>
      <div className="page-title">
        <h1>Work詳細</h1>
        <span>{work.work_id}</span>
      </div>

      <div className="card">
        <div className="grid two">
          <div>
            <div className="label">Status</div>
            <select className="select" value={form.status} onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))}>
              {['NEW', 'TRIAGED', 'IN_PROGRESS', 'WAITING', 'DONE', 'CANCELED'].map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </div>
          <div>
            <div className="label">Owner</div>
            <input className="input" value={form.owner} onChange={(event) => setForm((prev) => ({ ...prev, owner: event.target.value }))} placeholder="owner@example.com" />
          </div>
          <div>
            <div className="label">Due (JST)</div>
            <input
              className="input"
              value={form.due_at}
              onChange={(event) => setForm((prev) => ({ ...prev, due_at: event.target.value }))}
              placeholder="YYYY-MM-DD HH:MM"
            />
          </div>
          <div>
            <div className="label">Priority Hint</div>
            <div className="notice">{work.priority_hint || '—'}</div>
          </div>
          <div>
            <div className="label">Next Action</div>
            <input
              className="input"
              value={form.next_action}
              onChange={(event) => setForm((prev) => ({ ...prev, next_action: event.target.value }))}
              placeholder="次アクション"
            />
          </div>
          <div>
            <div className="label">Source Ref</div>
            <div className="notice">{work.source_ref || '—'}</div>
          </div>
        </div>
        <div className="grid">
          <div>
            <div className="label">Summary</div>
            <textarea
              className="textarea"
              value={form.summary}
              onChange={(event) => setForm((prev) => ({ ...prev, summary: event.target.value }))}
              placeholder="要約"
            />
          </div>
          <div>
            <div className="label">Closed Reason</div>
            <textarea
              className="textarea"
              value={form.closed_reason}
              onChange={(event) => setForm((prev) => ({ ...prev, closed_reason: event.target.value }))}
              placeholder="完了/キャンセル理由"
            />
          </div>
        </div>

        <div className="toolbar">
          <button className="button" type="button" onClick={handleSave} disabled={!hasChanges}>
            保存
          </button>
          <button className="button secondary" type="button" onClick={fetchDetail}>
            再読み込み
          </button>
          {saveMessage && <div className="notice">{saveMessage}</div>}
          {error && <div className="error">{error}</div>}
        </div>

        <div className="tabs">
          <button className={`tab ${tab === 'intake' ? 'active' : ''}`} onClick={() => setTab('intake')}>
            IntakeEvents
          </button>
          <button className={`tab ${tab === 'artifacts' ? 'active' : ''}`} onClick={() => setTab('artifacts')}>
            Artifacts
          </button>
          <button className={`tab ${tab === 'ai' ? 'active' : ''}`} onClick={() => setTab('ai')}>
            AI Outputs
          </button>
          <button className={`tab ${tab === 'ops' ? 'active' : ''}`} onClick={() => setTab('ops')}>
            OpsLog
          </button>
        </div>

        {tab === 'intake' && (
          <div className="card">
            {intakeEvents.length === 0 ? (
              <div className="notice">Intakeイベントはまだありません。</div>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Subject</th>
                    <th>From</th>
                    <th>Payload</th>
                  </tr>
                </thead>
                <tbody>
                  {intakeEvents.map((event) => (
                    <tr key={event.event_id}>
                      <td>{formatJst(event.created_at)}</td>
                      <td>{event.subject}</td>
                      <td>{event.from_address}</td>
                      <td>{event.payload_text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'artifacts' && (
          <div className="card">
            <div className="toolbar">
              <label className="button">
                Upload
                <input
                  type="file"
                  style={{ display: 'none' }}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) {
                      void handleUpload(file);
                      event.target.value = '';
                    }
                  }}
                />
              </label>
              <div>
                <input
                  className="input"
                  placeholder="artifact_id を入力してリンク"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      const value = (event.target as HTMLInputElement).value.trim();
                      void handleLinkExisting(value);
                      (event.target as HTMLInputElement).value = '';
                    }
                  }}
                />
              </div>
            </div>
            <table className="table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Status</th>
                  <th>Size</th>
                  <th>Type</th>
                  <th>Role</th>
                  <th>Created</th>
                  <th>Download</th>
                </tr>
              </thead>
              <tbody>
                {artifacts.map((artifact) => (
                  <tr key={artifact.artifact_id}>
                    <td>{artifact.artifact_id}</td>
                    <td>{artifact.status}</td>
                    <td>{artifact.size_bytes}</td>
                    <td>{artifact.content_type}</td>
                    <td>{artifact.role ?? '-'}</td>
                    <td>{formatJst(artifact.created_at)}</td>
                    <td>
                      <button
                        className="button ghost"
                        type="button"
                        disabled={artifact.status !== 'READY'}
                        onClick={() => void handleDownload(artifact.artifact_id)}
                      >
                        取得
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'ai' && (
          <div className="card">
            {aiOutputs.length === 0 ? (
              <div className="notice">AI出力はまだありません。</div>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Content</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {aiOutputs.map((output) => (
                    <tr key={output.id}>
                      <td>{output.type}</td>
                      <td>{output.content}</td>
                      <td>{formatJst(output.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'ops' && (
          <div className="card">
            {opsLogs.length === 0 ? (
              <div className="notice">OpsLogはまだありません。</div>
            ) : (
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
                  {opsLogs.map((log) => (
                    <tr key={log.log_id}>
                      <td>{formatJst(log.created_at)}</td>
                      <td>{log.component}</td>
                      <td>{log.action}</td>
                      <td>{log.result}</td>
                      <td>{log.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
