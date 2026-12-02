import React, { useEffect, useState } from 'react';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatDate } from '../utils/formatters';
import { SponsorSearchField, SponsorHit } from '../components/employees/SponsorSearchField';
import { RefreshCw, Wallet, Mail, Bell } from 'lucide-react';

type EmailStatus = 'PENDING' | 'SENT' | 'FAILED' | 'NO_EMAIL';

type TopUpRow = {
  _id: string;
  employeeCode: string;
  amount: number;
  paymentNote?: string;
  createdAt: string;
  employeeId?: { employeeCode?: string; currentRank?: string };
  createdBy?: { fullName?: string };
  emailStatus?: EmailStatus;
  emailTo?: string;
  emailError?: string;
  inAppNotifiedAt?: string | null;
};

const EMAIL_BADGE: Record<EmailStatus, { label: string; className: string }> = {
  SENT: { label: 'Emailed', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  FAILED: { label: 'Email failed', className: 'bg-red-50 text-red-700 border-red-200' },
  NO_EMAIL: { label: 'No email on file', className: 'bg-slate-50 text-slate-600 border-slate-200' },
  PENDING: { label: 'Not notified', className: 'bg-amber-50 text-amber-700 border-amber-200' },
};

export const AgentTopUpPage: React.FC = () => {
  const toast = useToast();
  const [employeeId, setEmployeeId] = useState('');
  const [member, setMember] = useState<SponsorHit | null>(null);
  const [amount, setAmount] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<TopUpRow[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [resendingId, setResendingId] = useState<string | null>(null);

  const resend = async (row: TopUpRow) => {
    setResendingId(row._id);
    try {
      const res = await api.post(`/agent-topups/${row._id}/notify`);
      const updated: TopUpRow = res.data;
      setRows((prev) => prev.map((r) => (r._id === row._id ? { ...r, ...updated, employeeId: r.employeeId, createdBy: r.createdBy } : r)));
      if (updated.emailStatus === 'SENT') toast.success(`Email sent to ${updated.emailTo}.`);
      else if (updated.emailStatus === 'NO_EMAIL') toast.error('This member has no email on file.');
      else toast.error(updated.emailError || 'Email could not be sent.');
    } catch (err: any) {
      toast.error(err?.friendlyMessage || 'Could not resend.');
    } finally {
      setResendingId(null);
    }
  };

  const loadList = async () => {
    setLoadingList(true);
    try {
      const res = await api.get('/agent-topups');
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e?.friendlyMessage || 'Could not load top-ups.');
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    loadList();
  }, []);

  useEffect(() => {
    if (!employeeId) {
      setMember(null);
      return;
    }
    let cancelled = false;
    api.get(`/employees/${employeeId}`)
      .then((res) => {
        if (cancelled) return;
        const emp = res.data?.employee || res.data;
        if (!emp) return;
        setMember({
          id: String(emp.id || emp._id || employeeId),
          fullName: emp.userId?.fullName || emp.employeeCode || 'Agent',
          employeeCode: emp.employeeCode || '',
          currentRank: emp.currentRank || '',
        });
      })
      .catch(() => {
        if (!cancelled) setMember(null);
      });
    return () => { cancelled = true; };
  }, [employeeId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!member) {
      toast.error('Select a member first.');
      return;
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error('Enter a valid amount.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.post('/agent-topups', {
        employeeId: member.id,
        employeeCode: member.employeeCode,
        amount: value,
        paymentNote: paymentNote.trim(),
      });
      const saved: TopUpRow | undefined = res.data?.topUp;
      const recorded = `Top-up of ${formatCurrency(value)} recorded for ${member.fullName}.`;
      if (saved?.emailStatus === 'SENT') {
        toast.success(`${recorded} Member notified by email and in-app.`);
      } else if (saved?.emailStatus === 'NO_EMAIL') {
        toast.success(`${recorded} Notified in-app only (no email on file).`);
      } else {
        toast.error(`${recorded} But the email failed: ${saved?.emailError || 'unknown error'}. You can resend it from the list.`);
      }
      setAmount('');
      setPaymentNote('');
      setEmployeeId('');
      setMember(null);
      loadList();
    } catch (err: any) {
      toast.error(err?.friendlyMessage || 'Failed to save top-up.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-serif font-bold text-[#171A18]">Agent Top-Up</h2>
          <p className="text-xs text-[#171A18]/70 mt-1">
            Type a name or member ID → confirm → record payment amount
          </p>
        </div>
        <button
          type="button"
          onClick={loadList}
          className="p-2.5 rounded-xl bg-[#E8F0EC] border border-[#0B4F3C]/20 text-[#0B4F3C] hover:bg-[#0B4F3C] hover:text-white transition-colors cursor-pointer self-start"
          title="Refresh"
        >
          <RefreshCw className={`w-4 h-4 ${loadingList ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={submit} className="bg-white border border-[#0B4F3C]/15 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-[#0B4F3C] font-semibold text-sm">
            <Wallet className="w-4 h-4" />
            New top-up
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#171A18]/70 mb-1.5">Member ID</label>
            <SponsorSearchField
              value={employeeId}
              onChange={setEmployeeId}
              allowEmpty
              placeholder="Name or member ID (e.g. H&S-1042)"
              emptyHint="Start typing — matches appear as you type."
              missLabel="No matching member."
            />
          </div>

          {member && (
            <div className="rounded-xl bg-[#E8F0EC]/60 border border-[#0B4F3C]/15 px-4 py-3 text-sm space-y-1">
              <div>
                <span className="text-[#171A18]/60 text-xs">Name</span>
                <div className="font-semibold text-[#171A18]">{member.fullName}</div>
              </div>
              <div className="flex gap-6">
                <div>
                  <span className="text-[#171A18]/60 text-xs">ID</span>
                  <div className="font-medium">{member.employeeCode}</div>
                </div>
                <div>
                  <span className="text-[#171A18]/60 text-xs">Rank</span>
                  <div className="font-medium">{member.currentRank || '—'}</div>
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#171A18]/70 mb-1.5">Amount (₹)</label>
            <input
              type="number"
              min="1"
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2.5 rounded-xl border border-[#0B4F3C]/20 text-sm outline-none focus:border-[#0B4F3C]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#171A18]/70 mb-1.5">Payment note</label>
            <input
              value={paymentNote}
              onChange={(e) => setPaymentNote(e.target.value)}
              placeholder="UPI / cash / bank ref (optional)"
              className="w-full px-3 py-2.5 rounded-xl border border-[#0B4F3C]/20 text-sm outline-none focus:border-[#0B4F3C]"
            />
          </div>

          <button
            type="submit"
            disabled={saving || !member}
            className="w-full py-3 rounded-xl bg-[#0B4F3C] hover:bg-[#063B2D] text-white font-bold text-sm disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving…' : 'Record top-up'}
          </button>
        </form>

        <div className="bg-white border border-[#0B4F3C]/15 rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-[#171A18] mb-3">Recent top-ups</h3>
          {loadingList ? (
            <p className="text-xs text-[#171A18]/50">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="text-xs text-[#171A18]/50">No top-ups yet.</p>
          ) : (
            <ul className="divide-y divide-[#0B4F3C]/10 max-h-[28rem] overflow-y-auto">
              {rows.map((row) => {
                const status = EMAIL_BADGE[row.emailStatus || 'PENDING'];
                const canResend = row.emailStatus === 'FAILED' || !row.emailStatus || row.emailStatus === 'PENDING';
                return (
                  <li key={row._id} className="py-3 flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#171A18]">{row.employeeCode}</div>
                      <div className="text-xs text-[#171A18]/55 mt-0.5">
                        {formatDate(row.createdAt)}
                        {row.paymentNote ? ` · ${row.paymentNote}` : ''}
                        {row.createdBy?.fullName ? ` · by ${row.createdBy.fullName}` : ''}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${status.className}`}
                          title={row.emailStatus === 'FAILED' ? row.emailError : row.emailTo || undefined}
                        >
                          <Mail className="w-3 h-3" />
                          {status.label}
                        </span>
                        {row.inAppNotifiedAt && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold bg-emerald-50 text-emerald-700 border-emerald-200">
                            <Bell className="w-3 h-3" />
                            In-app
                          </span>
                        )}
                        {canResend && (
                          <button
                            type="button"
                            onClick={() => resend(row)}
                            disabled={resendingId === row._id}
                            className="text-[10px] font-bold text-[#0B4F3C] underline disabled:opacity-50 cursor-pointer"
                          >
                            {resendingId === row._id ? 'Sending…' : 'Resend'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="font-bold text-[#0B4F3C] whitespace-nowrap">{formatCurrency(row.amount)}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
