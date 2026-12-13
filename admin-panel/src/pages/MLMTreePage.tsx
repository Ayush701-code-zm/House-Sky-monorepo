import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { MLMTreeNode, Employee } from '../types';
import { MLMTreeVisualizer } from '../components/mlm/MLMTreeVisualizer';
import { InviteLinkCard } from '../components/employees/InviteLinkCard';
import { Award, ShieldCheck, ChevronDown, ChevronUp, Users, Search, Network, List, X } from 'lucide-react';

type ViewMode = 'tree' | 'list';

const employeeId = (emp: Employee) => (emp as any)._id || emp.id;
const employeeName = (emp: Employee) => (emp.userId ? emp.userId.fullName : emp.employeeCode);
const sponsorName = (emp: Employee) => {
  const parent = emp.parentId;
  if (!parent || typeof parent !== 'object') return '—';
  return parent.userId?.fullName || parent.employeeCode || '—';
};

export const MLMTreePage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewMode: ViewMode = searchParams.get('view') === 'list' ? 'list' : 'tree';
  const [treeData, setTreeData] = useState<MLMTreeNode | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedRootId, setSelectedRootId] = useState<string>('');
  const [rankRules, setRankRules] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [showMatrix, setShowMatrix] = useState<boolean>(false); // Collapsed by default for clean space!
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showMatches, setShowMatches] = useState<boolean>(false);
  const [includeAdmins, setIncludeAdmins] = useState<boolean>(false);

  const setViewMode = (mode: ViewMode) => {
    const next = new URLSearchParams(searchParams);
    if (mode === 'list') next.set('view', 'list');
    else next.delete('view');
    setSearchParams(next, { replace: true });
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const searchMatches = useMemo(() => {
    if (!normalizedQuery) return [];
    return employees.filter(
      (emp) =>
        employeeName(emp).toLowerCase().includes(normalizedQuery) ||
        emp.employeeCode.toLowerCase().includes(normalizedQuery)
    );
  }, [employees, normalizedQuery]);

  const adminCount = employees.filter((emp) => emp.userId?.role === 'ADMIN').length;
  const listRows = useMemo(() => {
    const base = normalizedQuery ? searchMatches : employees;
    return base
      .filter((emp) => includeAdmins || emp.userId?.role !== 'ADMIN')
      .slice()
      .sort((a, b) => employeeName(a).localeCompare(employeeName(b)));
  }, [employees, searchMatches, normalizedQuery, includeAdmins]);

  useEffect(() => {
    fetchInitialData();
  }, []);

  const fetchInitialData = async () => {
    try {
      setIsLoading(true);
      const [treeRes, rulesRes, empRes] = await Promise.all([
        api.get('/mlm/tree'),
        api.get('/mlm/rank-rules'),
        api.get('/employees')
      ]);

      setTreeData(treeRes.data);
      setRankRules(rulesRes.data);
      setEmployees(empRes.data);

      if (treeRes.data && treeRes.data.id) {
        setSelectedRootId(treeRes.data.id);
      }
    } catch (error) {
      console.error('Failed to load MLM network data', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRootChange = async (rootId: string) => {
    if (!rootId) return;
    setSelectedRootId(rootId);
    try {
      setIsLoading(true);
      const treeRes = await api.get(`/mlm/tree?rootId=${rootId}`);
      setTreeData(treeRes.data);
    } catch (error) {
      console.error('Failed to fetch tree for root ID', error);
    } finally {
      setIsLoading(false);
    }
  };

  const salesDirectors = employees.filter(
    (e) => e.currentRank === 'Sales Director' || e.currentRank === 'Core Member'
  );

  const isRankMeetingNumbers = (emp: Employee) => {
    const rule = rankRules.find((r) => r.rank === emp.currentRank);
    if (!rule) return true;
    return (
      (emp.selfSalesCount || 0) >= (rule.minSelfSales || 0) &&
      (emp.teamSalesCount || 0) >= (rule.minTeamSales || 0)
    );
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200 min-w-0 max-w-full">
      <InviteLinkCard />
      {/* Sleek Page Header Toolbar */}
      <div className="bg-white p-5 rounded-2xl border border-[#0B4F3C]/10 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-bold text-[#171A18] tracking-tight">
            Multi-Level Network Hierarchy
          </h2>
          <p className="text-xs text-[#171A18]/60 mt-0.5 font-light">
            Interactive downline tree visualizer & Sales Director network topology
          </p>
        </div>

        {/* Tree Root Leader Selector Dropdown & Filter Actions */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex rounded-xl border border-[#0B4F3C]/20 overflow-hidden text-xs font-bold">
            <button
              type="button"
              onClick={() => setViewMode('tree')}
              className={`px-3 py-2 flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'tree' ? 'bg-[#0B4F3C] text-white' : 'bg-[#FDFCF0] text-[#0B4F3C] hover:bg-[#E8F0EC]'
              }`}
            >
              <Network className="w-4 h-4" /> Tree
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-3 py-2 flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'list' ? 'bg-[#0B4F3C] text-white' : 'bg-[#FDFCF0] text-[#0B4F3C] hover:bg-[#E8F0EC]'
              }`}
            >
              <List className="w-4 h-4" /> Members List
            </button>
          </div>

          <div className="relative">
            <div className="flex items-center gap-2 bg-[#FDFCF0] px-3 py-1.5 rounded-xl border border-[#0B4F3C]/15 w-64">
              <Search className="w-4 h-4 text-[#0B4F3C] shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowMatches(true);
                }}
                onFocus={() => setShowMatches(true)}
                onBlur={() => setTimeout(() => setShowMatches(false), 150)}
                placeholder="Search member by name or code"
                className="bg-transparent text-xs font-semibold text-[#171A18] focus:outline-none w-full py-0.5"
              />
              {searchQuery && (
                <button type="button" onClick={() => setSearchQuery('')} className="text-[#171A18]/50 hover:text-[#171A18] cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {viewMode === 'tree' && showMatches && normalizedQuery && (
              <div className="absolute z-30 mt-1 w-80 max-h-72 overflow-y-auto bg-white rounded-xl border border-[#0B4F3C]/20 shadow-lg">
                {searchMatches.length === 0 ? (
                  <p className="p-3 text-xs text-[#171A18]/60">No member matches “{searchQuery}”.</p>
                ) : (
                  searchMatches.slice(0, 12).map((emp) => (
                    <button
                      key={employeeId(emp)}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setShowMatches(false);
                        setSearchQuery(employeeName(emp));
                        setViewMode('tree');
                        // Keep the full company tree so the match can be highlighted in place.
                      }}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-[#E8F0EC] border-b border-[#0B4F3C]/5 last:border-0 cursor-pointer"
                    >
                      <span className="font-bold text-[#171A18]">{employeeName(emp)}</span>
                      <span className="text-[#0B4F3C] font-mono ml-1.5">{emp.employeeCode}</span>
                      <span className="block text-[10px] text-[#171A18]/60">
                        {emp.currentRank} · Sponsor: {sponsorName(emp)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          <button
            onClick={() => setShowMatrix(!showMatrix)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
              showMatrix
                ? 'bg-[#0B4F3C] text-white border-[#0B4F3C]'
                : 'bg-[#FDFCF0] text-[#0B4F3C] hover:bg-[#E8F0EC] border-[#0B4F3C]/20'
            }`}
          >
            <Award className="w-4 h-4" />
            <span>Rank Matrix & Rules</span>
            {showMatrix ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <div className="flex items-center gap-2 bg-[#FDFCF0] px-3.5 py-1.5 rounded-xl border border-[#0B4F3C]/15">
            <ShieldCheck className="w-4 h-4 text-[#0B4F3C] shrink-0" />
            <select
              value={selectedRootId}
              onChange={(e) => handleRootChange(e.target.value)}
              className="bg-transparent text-xs font-bold text-[#171A18] focus:outline-none cursor-pointer"
            >
              <option value="">-- Select Root Leader --</option>
              {employees.map((emp) => {
                const empId = (emp as any)._id || emp.id;
                const empName = emp.userId ? emp.userId.fullName : emp.employeeCode;
                return (
                  <option key={empId} value={empId}>
                    {empName} ({emp.employeeCode} - {emp.currentRank})
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      </div>

      {/* Collapsible Qualification Matrix & Directors Section */}
      {showMatrix && (
        <div className="space-y-4 animate-in slide-in-from-top-3 duration-200">
          {/* Top Sales Directors Pill Bar */}
          {salesDirectors.length > 0 && (
            <div className="bg-white p-4 rounded-2xl border border-[#0B4F3C]/10 flex items-center gap-3 flex-wrap shadow-xs">
              <span className="text-xs font-bold text-[#0B4F3C] uppercase tracking-wider flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#0B4F3C]" /> Top Directors ({salesDirectors.length}):
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                {salesDirectors.map((dir) => {
                  const dirId = (dir as any)._id || dir.id;
                  const dirName = dir.userId ? dir.userId.fullName : dir.employeeCode;
                  const isSelected = selectedRootId === dirId;
                  return (
                    <button
                      key={dirId}
                      onClick={() => handleRootChange(dirId)}
                      className={`px-3 py-1 rounded-full text-xs font-bold transition-all border cursor-pointer ${
                        isSelected
                          ? 'bg-[#0B4F3C] text-white border-[#0B4F3C] shadow-xs'
                          : 'bg-[#FDFCF0] text-[#0B4F3C] hover:bg-[#E8F0EC] border-[#0B4F3C]/20'
                      }`}
                    >
                      ⭐ {dirName} ({dir.currentRank})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Qualification Matrix Cards */}
          <div className="bg-white p-5 rounded-2xl border border-[#0B4F3C]/10 shadow-xs space-y-3">
            <h3 className="text-xs font-bold text-[#0B4F3C] uppercase tracking-wider flex items-center gap-2">
              <Award className="w-4 h-4" /> Business Plan Qualification Matrix
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
              {rankRules.map((rule, idx) => (
                <div key={idx} className="bg-[#FDFCF0] p-3 rounded-xl border border-[#0B4F3C]/15 hover:border-[#0B4F3C]/40 transition-all">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#171A18]">{rule.rank}</span>
                    <span className="text-[#0B4F3C] font-extrabold">{rule.commissionPercent}%</span>
                  </div>
                  <div className="mt-2 text-[10px] text-[#171A18]/70 space-y-0.5">
                    <p>Self Sales: <span className="text-[#171A18] font-bold">{rule.minSelfSales}</span></p>
                    <p>Team Sales: <span className="text-[#171A18] font-bold">{rule.minTeamSales}</span></p>
                    <p>Min Legs: <span className="text-[#171A18] font-bold">{rule.minLegs}</span></p>
                    {rule.minSalesDirectors > 0 && (
                      <p>Sales Directors: <span className="text-[#171A18] font-bold">{rule.minSalesDirectors}</span></p>
                    )}
                    {rule.timeLimitDays && (
                      <p className="text-amber-700 font-semibold mt-1">Window: {rule.timeLimitDays} days</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Primary Focus: Visual Tree Graph Container */}
      {isLoading ? (
        <div className="flex justify-center p-16 bg-white rounded-2xl border border-[#0B4F3C]/10 shadow-xs">
          <div className="w-8 h-8 border-4 border-[#0B4F3C] border-t-transparent rounded-full animate-spin"></div>
        </div>
      ) : viewMode === 'list' ? (
        <div className="bg-white rounded-2xl border border-[#0B4F3C]/10 shadow-xs overflow-hidden">
          <div className="flex items-center justify-between gap-3 flex-wrap px-5 py-3 border-b border-[#0B4F3C]/10">
            <p className="text-xs font-bold text-[#0B4F3C] flex items-center gap-1.5">
              <Users className="w-4 h-4" />
              {listRows.length} member{listRows.length === 1 ? '' : 's'}
              {normalizedQuery ? ` matching “${searchQuery.trim()}”` : ''}
            </p>
            {adminCount > 0 && (
              <label className="flex items-center gap-2 text-xs text-[#171A18]/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAdmins}
                  onChange={(e) => setIncludeAdmins(e.target.checked)}
                  className="accent-[#0B4F3C]"
                />
                Include admin accounts ({adminCount})
              </label>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-[#171A18]">
              <thead className="bg-[#E8F0EC] text-[#0B4F3C] uppercase text-[10px] font-bold border-b border-[#0B4F3C]/15">
                <tr>
                  <th className="p-3">Name</th>
                  <th className="p-3">Code</th>
                  <th className="p-3">Rank</th>
                  <th className="p-3">Numbers OK?</th>
                  <th className="p-3">Sponsor</th>
                  <th className="p-3 text-right">Self Sales</th>
                  <th className="p-3 text-right">Team Sales</th>
                  <th className="p-3 text-right">Legs</th>
                  <th className="p-3">Joined</th>
                  <th className="p-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0B4F3C]/10">
                {listRows.map((emp) => (
                  <tr key={employeeId(emp)} className="hover:bg-[#E8F0EC]/40 transition-colors">
                    <td className="p-3 font-bold">
                      {employeeName(emp)}
                      {emp.userId?.role === 'ADMIN' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-amber-50 text-amber-700 border border-amber-200">
                          ADMIN
                        </span>
                      )}
                    </td>
                    <td className="p-3 font-mono text-[#0B4F3C]">{emp.employeeCode}</td>
                    <td className="p-3">
                      <span className="px-2 py-0.5 rounded-full bg-[#E8F0EC] text-[#0B4F3C] text-[10px] font-bold border border-[#0B4F3C]/20">
                        {emp.currentRank}
                      </span>
                    </td>
                    <td className="p-3">
                      {isRankMeetingNumbers(emp) ? (
                        <span className="text-[10px] font-bold text-emerald-700">Meets table</span>
                      ) : (
                        <span
                          className="text-[10px] font-bold text-amber-700"
                          title="Title kept (no demote). Commission is 0% until numbers catch up."
                        >
                          Below table
                        </span>
                      )}
                    </td>
                    <td className="p-3">{sponsorName(emp)}</td>
                    <td className="p-3 text-right font-bold">{emp.selfSalesCount ?? 0}</td>
                    <td className="p-3 text-right font-bold text-[#0B4F3C]">{emp.teamSalesCount ?? 0}</td>
                    <td className="p-3 text-right">{emp.activeLegsCount ?? 0}</td>
                    <td className="p-3 text-[#171A18]/70">
                      {emp.joiningDate ? new Date(emp.joiningDate).toLocaleDateString('en-IN') : '—'}
                    </td>
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={() => {
                          setViewMode('tree');
                          handleRootChange(employeeId(emp));
                        }}
                        className="text-[10px] font-bold text-[#0B4F3C] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        View in tree
                      </button>
                    </td>
                  </tr>
                ))}
                {listRows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="p-6 text-center text-[#171A18]/60">No members found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : treeData ? (
        <MLMTreeVisualizer treeData={treeData} highlightQuery={searchQuery} />
      ) : (
        <div className="text-center p-12 bg-white rounded-2xl border border-[#0B4F3C]/10 text-[#171A18]/60 text-xs">
          No downline hierarchy data available for this root leader.
        </div>
      )}
    </div>
  );
};
