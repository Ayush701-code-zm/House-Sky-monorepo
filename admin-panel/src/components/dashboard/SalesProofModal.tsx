import React, { useEffect, useState } from 'react';
import { X, Loader2, Download } from 'lucide-react';
import api from '../../services/api';
import { formatCurrency } from '../../utils/formatters';

export type SalesProofScope = 'all' | 'month';

interface SaleRow {
  id: string;
  date: string;
  amount: number;
  paymentMode: string;
  buyerName: string;
  plotNo: string;
  projectName: string;
  sellerName: string;
  sellerCode: string;
}

interface SalesProofModalProps {
  scope: SalesProofScope;
  onClose: () => void;
}

const formatDate = (value: string) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const SalesProofModal: React.FC<SalesProofModalProps> = ({ scope, onClose }) => {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [totalAmount, setTotalAmount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await api.get('/dashboard/sales', { params: { scope } });
        if (cancelled) return;
        setSales(res.data.sales || []);
        setTotalAmount(res.data.totalAmount || 0);
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.friendlyMessage || 'Failed to load sales proof list.');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [scope]);

  const title = scope === 'month' ? 'Monthly Revenue — Sales Proof' : 'Total Sales Revenue — Proof';
  const subtitle =
    scope === 'month'
      ? 'Completed sales this calendar month (same source as the Monthly Revenue KPI)'
      : 'Every completed sale transaction (same source as Total Sales Revenue)';

  const handleExportCsv = () => {
    const headers = ['Date', 'Project', 'Plot', 'Buyer', 'Seller', 'Amount', 'Payment'];
    const rows = sales.map((s) => [
      formatDate(s.date),
      s.projectName || '',
      s.plotNo || '',
      s.buyerName || '',
      s.sellerName || '',
      String(s.amount ?? 0),
      s.paymentMode || ''
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sales_proof_${scope}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-[#FDFCF0] w-full max-w-4xl max-h-[90vh] rounded-2xl border border-[#0B4F3C]/20 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4 p-5 border-b border-[#0B4F3C]/10">
          <div>
            <h3 className="text-lg font-serif font-bold text-[#171A18]">{title}</h3>
            <p className="text-xs text-[#171A18]/70 mt-1">{subtitle}</p>
            {!isLoading && !error && (
              <p className="text-xs font-bold text-[#0B4F3C] mt-2">
                {sales.length} sale{sales.length === 1 ? '' : 's'} · Total {formatCurrency(totalAmount)}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isLoading && sales.length > 0 && (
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

        <div className="flex-1 overflow-auto p-5">
          {isLoading && (
            <div className="flex items-center justify-center gap-2 py-16 text-[#0B4F3C] text-sm font-bold">
              <Loader2 className="w-5 h-5 animate-spin" /> Loading sales…
            </div>
          )}
          {error && !isLoading && (
            <p className="text-center py-16 text-sm text-red-700 font-medium">{error}</p>
          )}
          {!isLoading && !error && sales.length === 0 && (
            <p className="text-center py-16 text-sm text-[#171A18]/60">No completed sales in this scope.</p>
          )}
          {!isLoading && !error && sales.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-[#0B4F3C]/15 bg-white">
              <table className="w-full text-left text-xs text-[#171A18]">
                <thead className="bg-[#E8F0EC] text-[#0B4F3C] uppercase text-[10px] font-bold border-b border-[#0B4F3C]/15">
                  <tr>
                    <th className="p-3">Date</th>
                    <th className="p-3">Project</th>
                    <th className="p-3">Plot</th>
                    <th className="p-3">Buyer</th>
                    <th className="p-3">Seller</th>
                    <th className="p-3 text-right">Amount</th>
                    <th className="p-3">Pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0B4F3C]/10">
                  {sales.map((s) => (
                    <tr key={s.id} className="hover:bg-[#E8F0EC]/40">
                      <td className="p-3 whitespace-nowrap">{formatDate(s.date)}</td>
                      <td className="p-3">{s.projectName || '—'}</td>
                      <td className="p-3 font-mono font-bold text-[#0B4F3C]">{s.plotNo || '—'}</td>
                      <td className="p-3 font-bold">{s.buyerName || '—'}</td>
                      <td className="p-3">
                        {s.sellerName}
                        {s.sellerCode ? (
                          <span className="block text-[10px] text-[#171A18]/50 font-mono">{s.sellerCode}</span>
                        ) : null}
                      </td>
                      <td className="p-3 text-right font-bold tabular-nums">{formatCurrency(s.amount)}</td>
                      <td className="p-3 text-[10px] font-bold text-[#171A18]/70">{s.paymentMode || '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-[#E8F0EC]/60 font-bold">
                    <td className="p-3" colSpan={5}>
                      Total
                    </td>
                    <td className="p-3 text-right tabular-nums text-[#0B4F3C]">{formatCurrency(totalAmount)}</td>
                    <td className="p-3" />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
