import React, { useEffect, useState } from 'react';
import { X, Loader2, Download } from 'lucide-react';
import api from '../../services/api';
import { formatCurrency, formatNumber } from '../../utils/formatters';

export type PlotProofStatus =
  | 'ALL'
  | 'AVAILABLE'
  | 'BOOKED'
  | 'PENDING'
  | 'AGREEMENT'
  | 'SOLD'
  | 'SOLD_WITH_SALE'
  | 'SOLD_NO_SALE';

interface PlotRow {
  id: string;
  plotNo: string;
  block: string;
  status: string;
  price: number;
  totalCost: number;
  sizeSqft: number;
  ownerName: string;
  projectName: string;
  projectCode: string;
  hasSaleRecord: boolean;
}

interface Counts {
  ALL: number;
  AVAILABLE: number;
  BOOKED: number;
  PENDING: number;
  AGREEMENT: number;
  SOLD: number;
  SOLD_WITH_SALE: number;
  SOLD_NO_SALE: number;
}

interface PlotInventoryProofModalProps {
  initialStatus?: PlotProofStatus;
  onClose: () => void;
}

const TABS: { key: PlotProofStatus; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'AVAILABLE', label: 'Available' },
  { key: 'BOOKED', label: 'Booked' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'AGREEMENT', label: 'Agreement' },
  { key: 'SOLD', label: 'Sold' },
  { key: 'SOLD_WITH_SALE', label: 'Sold + sale' },
  { key: 'SOLD_NO_SALE', label: 'Sold, no sale' }
];

const statusBadge = (status: string) => {
  switch (status) {
    case 'AVAILABLE':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'BOOKED':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'PENDING':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'AGREEMENT':
      return 'bg-violet-50 text-violet-800 border-violet-200';
    case 'SOLD':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-[#E8F0EC] text-[#0B4F3C] border-[#0B4F3C]/20';
  }
};

export const PlotInventoryProofModal: React.FC<PlotInventoryProofModalProps> = ({
  initialStatus = 'ALL',
  onClose
}) => {
  const [status, setStatus] = useState<PlotProofStatus>(initialStatus);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [plots, setPlots] = useState<PlotRow[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await api.get('/dashboard/plots', { params: { status } });
        if (cancelled) return;
        setPlots(res.data.plots || []);
        setCounts(res.data.counts || null);
      } catch (err: any) {
        if (!cancelled) setError(err?.friendlyMessage || 'Failed to load plot inventory proof.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [status]);

  const handleExportCsv = () => {
    const headers = ['Project', 'Block', 'Plot', 'Status', 'Sale record', 'Owner', 'Size sqft', 'Price'];
    const rows = plots.map((p) => [
      p.projectName || '',
      p.block || '',
      p.plotNo || '',
      p.status || '',
      p.hasSaleRecord ? 'YES' : 'NO',
      p.ownerName || '',
      String(p.sizeSqft ?? 0),
      String(p.price ?? 0)
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plot_inventory_${status}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabCount = (key: PlotProofStatus) => (counts ? counts[key] : undefined);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-[#FDFCF0] w-full max-w-5xl max-h-[90vh] rounded-2xl border border-[#0B4F3C]/20 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4 p-5 border-b border-[#0B4F3C]/10">
          <div>
            <h3 className="text-lg font-serif font-bold text-[#171A18]">Plot Inventory — Proof</h3>
            <p className="text-xs text-[#171A18]/70 mt-1">
              Same live inventory as Total Real Estate Plots. Sold with a sale record produce revenue/commission; sold without do not.
            </p>
            {counts && (
              <p className="text-xs font-bold text-[#0B4F3C] mt-2">
                {formatNumber(counts.ALL)} total · {formatNumber(counts.AVAILABLE)} available · {formatNumber(counts.SOLD)} sold
                {counts.SOLD_NO_SALE > 0 ? ` (${formatNumber(counts.SOLD_NO_SALE)} without sale record)` : ''}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isLoading && plots.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="px-3 py-2 rounded-xl bg-[#E8F0EC] text-[#0B4F3C] text-xs font-bold hover:bg-[#0B4F3C] hover:text-white transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-[#E8F0EC] text-[#0B4F3C] hover:bg-[#0B4F3C] hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 pt-3 pb-2 flex flex-wrap gap-1.5 border-b border-[#0B4F3C]/10">
          {TABS.map((tab) => {
            const active = status === tab.key;
            const n = tabCount(tab.key);
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatus(tab.key)}
                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B4F3C] text-white border-[#0B4F3C]'
                    : 'bg-white text-[#0B4F3C] border-[#0B4F3C]/20 hover:border-[#0B4F3C]'
                }`}
              >
                {tab.label}
                {n != null ? ` (${formatNumber(n)})` : ''}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-auto p-5">
          {isLoading && (
            <div className="flex items-center justify-center gap-2 py-16 text-[#0B4F3C] text-sm font-bold">
              <Loader2 className="w-5 h-5 animate-spin" /> Loading plots…
            </div>
          )}
          {error && !isLoading && (
            <p className="text-center py-16 text-sm text-red-700 font-medium">{error}</p>
          )}
          {!isLoading && !error && plots.length === 0 && (
            <p className="text-center py-16 text-sm text-[#171A18]/60">No plots in this filter.</p>
          )}
          {!isLoading && !error && plots.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-[#0B4F3C]/15 bg-white">
              <table className="w-full text-left text-xs text-[#171A18]">
                <thead className="bg-[#E8F0EC] text-[#0B4F3C] uppercase text-[10px] font-bold border-b border-[#0B4F3C]/15">
                  <tr>
                    <th className="p-3">Project</th>
                    <th className="p-3">Block</th>
                    <th className="p-3">Plot</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Sale record</th>
                    <th className="p-3">Owner</th>
                    <th className="p-3 text-right">Size</th>
                    <th className="p-3 text-right">Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0B4F3C]/10">
                  {plots.map((p) => (
                    <tr key={p.id} className="hover:bg-[#E8F0EC]/40">
                      <td className="p-3">{p.projectName || '—'}</td>
                      <td className="p-3 font-mono">{p.block || '—'}</td>
                      <td className="p-3 font-mono font-bold text-[#0B4F3C]">{p.plotNo}</td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadge(p.status)}`}>
                          {p.status}
                        </span>
                      </td>
                      <td className="p-3">
                        {p.status === 'SOLD' ? (
                          p.hasSaleRecord ? (
                            <span className="text-[10px] font-bold text-emerald-700">Yes</span>
                          ) : (
                            <span className="text-[10px] font-bold text-amber-700" title="Marked SOLD without a completed sale — no revenue/commission">
                              No
                            </span>
                          )
                        ) : (
                          <span className="text-[10px] text-[#171A18]/40">—</span>
                        )}
                      </td>
                      <td className="p-3">{p.ownerName || '—'}</td>
                      <td className="p-3 text-right tabular-nums">{formatNumber(p.sizeSqft)}</td>
                      <td className="p-3 text-right font-bold tabular-nums">{formatCurrency(p.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
