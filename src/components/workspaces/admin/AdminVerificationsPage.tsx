import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Download, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';

interface ReviewQueueItem {
  verificationId: string;
  subjectUserId: string;
  applicantName: string;
  documentType: string;
  maskedDocumentReference: string;
  evidenceNotes: string;
  evidenceAvailable: boolean;
  status: 'pending' | 'verified' | 'rejected' | string;
  rejectionReason: string | null;
  trustSyncStatus: 'pending' | 'synced' | 'unknown';
  submittedAt: string | null;
}

export const AdminVerificationsPage: React.FC = () => {
  const { user, reviewIdentityVerification } = useAuth();
  const [requests, setRequests] = useState<ReviewQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [inspectedEvidenceIds, setInspectedEvidenceIds] = useState<string[]>([]);

  const loadQueue = useCallback(async (cursor?: string, append = false) => {
    if (!user) {
      setError('Sign in with an authorized reviewer account to access this queue.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const queueUrl = cursor ? `/api/verifications/review-queue?cursor=${encodeURIComponent(cursor)}` : '/api/verifications/review-queue';
      const response = await fetch(queueUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to load the identity review queue.');
      const pageItems = Array.isArray(data.requests) ? data.requests : [];
      setRequests((current) => append ? [...current, ...pageItems.filter((item: ReviewQueueItem) => !current.some((existing) => existing.verificationId === item.verificationId))] : pageItems);
      setNextCursor(typeof data.pagination?.nextCursor === 'string' ? data.pagination.nextCursor : null);
      setHasMore(data.pagination?.hasMore === true);
    } catch (err: any) {
      setError(err?.message || 'Unable to load the identity review queue.');
      if (!append) { setRequests([]); setNextCursor(null); setHasMore(false); }
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { void loadQueue(); }, [loadQueue]);

  const downloadEvidence = async (item: ReviewQueueItem) => {
    if (!user || !item.evidenceAvailable) return;
    setBusyId(item.verificationId);
    setError(null);
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/verifications/${encodeURIComponent(item.verificationId)}/evidence`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Unable to retrieve private identity evidence.');
      }
      const blob = await response.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `identity-evidence-${item.verificationId}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(objectUrl);
      setNotice('Private evidence was retrieved through the authorized reviewer endpoint.');
    } catch (err: any) {
      setError(err?.message || 'Unable to retrieve private identity evidence.');
    } finally {
      setBusyId(null);
    }
  };

  const review = async (item: ReviewQueueItem, decision: 'verified' | 'rejected') => {
    if (busyId) return;
    let reason = item.rejectionReason || undefined;
    if (decision === 'rejected' && item.status === 'pending') {
      const entered = window.prompt('Enter a clear reason for rejecting this identity submission:');
      if (!entered?.trim()) return;
      reason = entered.trim();
    }
    setBusyId(item.verificationId);
    setError(null);
    setNotice(null);
    try {
      const result = await reviewIdentityVerification(item.verificationId, item.subjectUserId, decision, reason, decision === 'verified' && inspectedEvidenceIds.includes(item.verificationId));
      setNotice(result.trustSyncPending
        ? 'The review is saved. Trust Passport synchronization remains pending; use Retry sync on this item.'
        : 'Review completed and Trust Passport synchronized.');
      await loadQueue();
    } catch (err: any) {
      setError(err?.message || 'The identity review could not be completed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
            <ShieldCheck className="w-4 h-4" />
            <span className="text-xs font-bold uppercase tracking-wide">Server-authorized review</span>
          </div>
          <h1 className="mt-1 text-2xl font-black text-slate-900 dark:text-white">Identity verification queue</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Only the server-authorized platform owner can access and review these submissions.</p>
        </div>
        <button type="button" onClick={() => void loadQueue()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200"><AlertCircle className="mr-2 inline h-4 w-4" />{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</div>}

      {loading && requests.length === 0 ? <div className="rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">Loading authorized review queue…</div>
        : requests.length === 0 ? <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">No pending identity reviews or synchronization retries.</div>
        : <div className="space-y-3">{requests.map((item) => {
          const syncPending = item.trustSyncStatus === 'pending';
          const pending = item.status === 'pending';
          return <article key={item.verificationId} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="font-bold text-slate-900 dark:text-white">{item.documentType.replace(/_/g, ' ')}</div>
                <div className="text-xs text-slate-600 dark:text-slate-300">Applicant: {item.applicantName || 'Applicant'}</div>
                <div className="text-xs text-slate-500">Applicant reference: {item.subjectUserId}</div>
                {item.maskedDocumentReference && <div className="text-xs text-slate-500">Masked document reference: {item.maskedDocumentReference}</div>}
                {item.evidenceNotes && <p className="mt-2 max-w-2xl whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300">Applicant notes: {item.evidenceNotes}</p>}
                {item.evidenceAvailable
                  ? <p className="mt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">Private identity evidence has passed server-side file validation.</p>
                  : <p className="mt-2 text-xs font-semibold text-amber-700 dark:text-amber-300">No validated identity evidence is attached to this submission.</p>}
                <div className="text-xs text-slate-500">Submission: {item.verificationId}</div>
                {item.submittedAt && <div className="flex items-center gap-1 text-xs text-slate-400"><Clock className="h-3 w-3" />{String(item.submittedAt)}</div>}
              </div>
              <div className="text-xs font-semibold">
                <span className={pending ? 'text-amber-600' : 'text-slate-500'}>{item.status}</span>
                {syncPending && <span className="ml-2 text-rose-600">· Trust sync pending</span>}
              </div>
            </div>
            {item.rejectionReason && <p className="mt-2 text-xs text-slate-500">Recorded reason: {item.rejectionReason}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              {pending ? <>
                {item.evidenceAvailable ? <>
                  <button type="button" disabled={!!busyId} onClick={() => void downloadEvidence(item)} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold disabled:opacity-50"><Download className="h-3.5 w-3.5" />Download private evidence</button>
                  <button type="button" disabled={!!busyId} onClick={() => setInspectedEvidenceIds((current) => current.includes(item.verificationId) ? current : [...current, item.verificationId])} className="inline-flex items-center gap-1 rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold text-amber-800 disabled:opacity-50">{inspectedEvidenceIds.includes(item.verificationId) ? 'Inspection confirmed' : 'I inspected this document'}</button>
                  <button type="button" disabled={!!busyId || !inspectedEvidenceIds.includes(item.verificationId)} onClick={() => void review(item, 'verified')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><CheckCircle2 className="h-3.5 w-3.5" />Approve after inspection</button>
                </> : <span className="self-center text-xs font-semibold text-amber-700 dark:text-amber-300">Approval unavailable until secure identity evidence is attached and validated.</span>}
                <button type="button" disabled={!!busyId} onClick={() => void review(item, 'rejected')} className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><XCircle className="h-3.5 w-3.5" />Reject</button>
              </> : syncPending ? <button type="button" disabled={!!busyId} onClick={() => void review(item, item.status as 'verified' | 'rejected')} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" />Retry sync</button> : <span className="text-xs text-emerald-600">Review and synchronization complete</span>}
              {busyId === item.verificationId && <span className="self-center text-xs text-slate-500">Processing…</span>}
            </div>
          </article>;
        })}{hasMore && nextCursor && <div className="flex justify-center pt-2"><button type="button" disabled={loading} onClick={() => void loadQueue(nextCursor, true)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50">{loading ? 'Loading…' : 'Load more reviews'}</button></div>}</div>}
    </div>
  );
};
