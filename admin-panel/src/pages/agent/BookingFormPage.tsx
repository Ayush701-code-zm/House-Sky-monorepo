import React, { useEffect, useMemo, useState } from 'react';
import api from '../../services/api';
import { DraftNotice } from '../../components/common/DraftNotice';
import { SponsorSearchField } from '../../components/employees/SponsorSearchField';
import { useAuth } from '../../context/AuthContext';
import { clearDraft } from '../../utils/formDraft';
import { mergeDraft, usePersistDraft } from '../../utils/useFormDraft';
import { fieldClass, PageFrame, panelClass, uploadImage } from './agentUi';

const DRAFT_KEY = 'hs-admin-booking-new';
const today = () => new Date().toISOString().slice(0, 10);
const EMPTY = {
  projectId: '',
  plotId: '',
  bookingAmount: '',
  bookingDate: today(),
  dimensions: '',
  depositPhotoUrl: '',
  secondaryAgentEmployeeId: '',
  termsAccepted: false,
};

export const BookingFormPage: React.FC = () => {
  const { user, employee } = useAuth();
  const boot = useMemo(() => mergeDraft(DRAFT_KEY, EMPTY), []);
  const [form, setForm] = useState({ ...boot.value, bookingDate: today() });
  const [restored, setRestored] = useState(boot.restored);
  const [projects, setProjects] = useState<any[]>([]);
  const [plots, setPlots] = useState<any[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const clear = usePersistDraft(DRAFT_KEY, form, EMPTY);

  const mainCode = employee?.employeeCode || '—';
  const mainName = user?.fullName || employee?.employeeCode || 'Logged-in agent';
  const mainId = employee?.id || '';

  useEffect(() => {
    api.get('/projects').then((res) => setProjects(Array.isArray(res.data) ? res.data : []));
  }, []);

  useEffect(() => {
    if (!form.projectId) {
      setPlots([]);
      return;
    }
    api.get('/plots', { params: { projectId: form.projectId } }).then((res) => {
      const rows = Array.isArray(res.data) ? res.data : [];
      setPlots(rows.filter((plot) => plot.status === 'AVAILABLE' || plot._id === form.plotId));
    });
  }, [form.projectId, form.plotId]);

  const plot = plots.find((item) => item._id === form.plotId);
  const set = (key: string, value: unknown) => setForm((prev) => ({ ...prev, [key]: value }));

  useEffect(() => {
    if (!plot) return;
    setForm((prev) => ({
      ...prev,
      dimensions: prev.dimensions || plot.dimensions || '',
    }));
  }, [plot?._id]);

  const onDeposit = async (file?: File) => {
    if (!file) return;
    setError('');
    try {
      const url = await uploadImage(file);
      set('depositPhotoUrl', url);
    } catch (err: any) {
      setError(err?.message || 'Upload failed.');
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!form.termsAccepted) {
      setError('Accept the booking terms before submitting.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/bookings', {
        projectId: form.projectId,
        plotId: form.plotId,
        customerName: '',
        fatherOrHusbandName: '',
        bookingAmount: Number(form.bookingAmount) || 0,
        bookingDate: form.bookingDate || today(),
        depositPhotoUrl: form.depositPhotoUrl || '',
        secondaryAgentEmployeeId: form.secondaryAgentEmployeeId || null,
        plotType: plot?.plotType || '',
        superBuiltUpSqft: plot?.superBuiltUpSqft || 0,
        buildUpArea: plot?.sizeSqft || 0,
        dimensions: form.dimensions.trim() || plot?.dimensions || '',
        termsAccepted: true,
      });
      clear();
      clearDraft(DRAFT_KEY);
      setForm({ ...EMPTY, bookingDate: today() });
      setRestored(false);
      setMessage(`Booking sent for verification. Reference ${res.data?._id || ''}. The company will confirm it after checking the deposit photo.`);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not submit the booking.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageFrame title="New booking" note="Short form: project, plot, dimensions, payment, and selling IDs.">
      {restored && <DraftNotice onDiscard={() => { clear(); clearDraft(DRAFT_KEY); setForm({ ...EMPTY, bookingDate: today() }); setRestored(false); }} />}
      <form onSubmit={submit} className="space-y-4">
        <section className={`${panelClass} p-4 space-y-3`}>
          <h3 className="text-sm font-bold text-[#0B4F3C]">Unit</h3>
          <label className="block text-xs font-semibold">Project / site name
            <select required className={fieldClass} value={form.projectId} onChange={(e) => setForm((prev) => ({ ...prev, projectId: e.target.value, plotId: '', dimensions: '' }))}>
              <option value="">Select project</option>
              {projects.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold">Plot / flat number
            <select required className={fieldClass} value={form.plotId} onChange={(e) => setForm((prev) => ({ ...prev, plotId: e.target.value, dimensions: '' }))}>
              <option value="">Select plot</option>
              {plots.map((item) => <option key={item._id} value={item._id}>{item.plotNo}{item.block ? ` · ${item.block}` : ''}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold">Plot dimension
            <input className={fieldClass} value={form.dimensions} onChange={(e) => set('dimensions', e.target.value)} placeholder="e.g. 30×40" />
          </label>
          {plot && (
            <p className="text-[11px] text-[#171A18]/60">
              Selected: {plot.plotNo}{plot.block ? ` · ${plot.block}` : ''}
              {plot.plotType ? ` · ${plot.plotType}` : ''}
              {plot.sizeSqft ? ` · ${plot.sizeSqft} sq ft` : ''}
            </p>
          )}
        </section>

        <section className={`${panelClass} p-4 space-y-3`}>
          <h3 className="text-sm font-bold text-[#0B4F3C]">Payment</h3>
          <label className="block text-xs font-semibold">Booking date
            <input type="date" readOnly className={`${fieldClass} bg-[#F3F6F4]`} value={form.bookingDate} />
          </label>
          <label className="block text-xs font-semibold">Booking amount
            <input required className={fieldClass} inputMode="numeric" value={form.bookingAmount} onChange={(e) => set('bookingAmount', e.target.value)} />
          </label>
          <label className="block text-xs font-semibold">Amount deposit photo
            <p className="text-[11px] text-[#171A18]/60">Image size must be less than 2 MB</p>
            <input type="file" accept="image/*,application/pdf" className="mt-1 text-xs" onChange={(e) => onDeposit(e.target.files?.[0])} />
            {form.depositPhotoUrl && <p className="text-[11px] text-[#0B4F3C] truncate">Uploaded</p>}
          </label>
        </section>

        <section className={`${panelClass} p-4 space-y-3`}>
          <h3 className="text-sm font-bold text-[#0B4F3C]">Selling executives</h3>
          <p className="text-[11px] text-[#171A18]/60">
            Main ID stays filled from your login. Search a secondary ID if another executive should share this booking.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-semibold">Main ID
              <input className={fieldClass} readOnly value={mainCode} />
            </label>
            <label className="block text-xs font-semibold">Main executive name
              <input className={fieldClass} readOnly value={mainName} />
            </label>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Secondary ID</label>
            <SponsorSearchField
              value={form.secondaryAgentEmployeeId}
              onChange={(id) => set('secondaryAgentEmployeeId', id)}
              allowEmpty
              excludeId={mainId}
              placeholder="Secondary member ID or name"
              emptyHint="Optional. Main ID above does not clear when you search here."
              missLabel="No matching executive."
            />
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold pt-2">
            <input type="checkbox" checked={form.termsAccepted} onChange={(e) => set('termsAccepted', e.target.checked)} />
            I agree to the plot booking terms
          </label>
          {error && <p className="text-sm text-red-700">{error}</p>}
          {message && <p className="text-sm text-[#0B4F3C]">{message}</p>}
          <button disabled={busy} className="w-full py-3 rounded-xl bg-[#0B4F3C] text-white font-bold disabled:opacity-50">
            {busy ? 'Sending…' : 'Send for company check'}
          </button>
        </section>
      </form>
    </PageFrame>
  );
};
