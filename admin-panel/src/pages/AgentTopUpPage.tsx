import React, { useEffect, useState } from 'react';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { formatCurrency, formatDate } from '../utils/formatters';
import { SponsorSearchField, SponsorHit } from '../components/employees/SponsorSearchField';
import { RefreshCw, Wallet } from 'lucide-react';

type TopUpRow = {
  _id: string;
  employeeCode: string;
  amount: number;
  paymentNote?: string;
  createdAt: string;
  employeeId?: { employeeCode?: string; currentRank?: string };
  createdBy?: { fullName?: string };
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
      await api.post('/agent-topups', {
        employeeId: member.id,
        employeeCode: member.employeeCode,
        amount: value,
        paymentNote: paymentNote.trim(),
      });
      toast.success(`Top-up of ${formatCurrency(value)} recorded for ${member.fullName}.`);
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
              {rows.map((row) => (
                <li key={row._id} className="py-3 flex items-start justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-[#171A18]">{row.employeeCode}</div>
                    <div className="text-xs text-[#171A18]/55 mt-0.5">
                      {formatDate(row.createdAt)}
                      {row.paymentNote ? ` · ${row.paymentNote}` : ''}
                      {row.createdBy?.fullName ? ` · by ${row.createdBy.fullName}` : ''}
                    </div>
                  </div>
                  <div className="font-bold text-[#0B4F3C] whitespace-nowrap">{formatCurrency(row.amount)}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
