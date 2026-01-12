'use client';

import { useState } from 'react';
import { apiPost, ApiError } from '@/lib/api';
import { currentJstInput, generateManualIds, toJstIso } from '@/lib/format';

interface AttachmentInput {
  artifact_id: string;
  role: string;
}

export default function IntakePage() {
  const [customerName, setCustomerName] = useState('');
  const [fromAddress, setFromAddress] = useState('');
  const [subject, setSubject] = useState('');
  const [payloadText, setPayloadText] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const [attachments, setAttachments] = useState<AttachmentInput[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const addAttachment = (artifactId: string) => {
    if (!artifactId) return;
    if (attachments.some((item) => item.artifact_id === artifactId)) return;
    setAttachments((prev) => [...prev, { artifact_id: artifactId, role: 'evidence' }]);
  };

  const handleUpload = async (file: File) => {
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
      const presign = await apiPost<{ artifact_id: string; upload_url: string }>(
        '/artifacts/presign',
        {
          source: 'manual',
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

      addAttachment(presign.artifact_id);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    setStatus(null);

    if (!customerName && !fromAddress) {
      setError('customer_name または from_address は必須です');
      return;
    }
    if (!subject && !payloadText) {
      setError('subject または payload_text を入力してください');
      return;
    }

    const ids = generateManualIds();
    const occurred = occurredAt ? toJstIso(occurredAt) : toJstIso(currentJstInput());
    if (!occurred) {
      setError('occurred_at は YYYY-MM-DD HH:MM で入力してください');
      return;
    }

    try {
      const response = await apiPost<{ result: string; work_id: string }>('/intake-events', {
        source: 'manual',
        external_id: ids.externalId,
        conversation_key: ids.conversationKey,
        occurred_at: occurred,
        from_address: fromAddress,
        subject,
        payload_text: payloadText,
        customer_name: customerName,
        attachments,
      });
      setStatus(`OK: ${response.work_id}`);
      setCustomerName('');
      setFromAddress('');
      setSubject('');
      setPayloadText('');
      setOccurredAt('');
      setAttachments([]);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.payload?.error?.message || apiError.message);
    }
  };

  return (
    <div>
      <div className="page-title">
        <h1>手動Intake</h1>
        <span>バックフィル/手動登録</span>
      </div>

      <div className="card">
        <div className="grid two">
          <div>
            <div className="label">Customer Name</div>
            <input className="input" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
          </div>
          <div>
            <div className="label">From Address</div>
            <input className="input" value={fromAddress} onChange={(event) => setFromAddress(event.target.value)} placeholder="customer@example.com" />
          </div>
          <div>
            <div className="label">Subject</div>
            <input className="input" value={subject} onChange={(event) => setSubject(event.target.value)} />
          </div>
          <div>
            <div className="label">Occurred At (JST)</div>
            <input className="input" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} placeholder="YYYY-MM-DD HH:MM" />
          </div>
        </div>

        <div>
          <div className="label">Payload</div>
          <textarea className="textarea" value={payloadText} onChange={(event) => setPayloadText(event.target.value)} />
        </div>

        <div className="card">
          <div className="label">Attachments</div>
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
            <input
              className="input"
              placeholder="artifact_id を入力して追加"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  const value = (event.target as HTMLInputElement).value.trim();
                  addAttachment(value);
                  (event.target as HTMLInputElement).value = '';
                }
              }}
            />
          </div>
          {attachments.length === 0 ? (
            <div className="notice">添付はまだありません。</div>
          ) : (
            <ul>
              {attachments.map((item) => (
                <li key={item.artifact_id}>{item.artifact_id}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="toolbar">
          <button className="button" type="button" onClick={handleSubmit}>
            登録
          </button>
          {status && <div className="notice">{status}</div>}
          {error && <div className="error">{error}</div>}
        </div>
      </div>
    </div>
  );
}
