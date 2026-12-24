import React, { useEffect, useRef, useState } from 'react';
import { MLMTreeNode } from '../../types';
import { Award, ChevronDown, ChevronRight } from 'lucide-react';

interface MLMTreeVisualizerProps {
  treeData: MLMTreeNode;
  highlightQuery?: string;
}

const matchesQuery = (node: MLMTreeNode, query: string) =>
  !!query &&
  (node.name.toLowerCase().includes(query) || node.employeeCode.toLowerCase().includes(query));

const TreeNodeCard: React.FC<{ node: MLMTreeNode; level: number; query: string }> = ({ node, level, query }) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const isMatch = matchesQuery(node, query);

  const getRankColor = (rank: string) => {
    switch (rank) {
      case 'Core Member': return 'from-[#C6A15B] to-[#8C6A2F] text-[#171A18] border-[#C6A15B]';
      case 'Sales Director': return 'from-[#0B4F3C] to-[#063B2D] text-white border-[#0B4F3C]';
      case 'Senior Sales Manager': return 'from-sky-700 to-sky-900 text-white border-sky-800';
      case 'Sales Manager': return 'from-cyan-700 to-sky-800 text-white border-cyan-700';
      case 'Business Development Manager': return 'from-emerald-700 to-teal-900 text-white border-emerald-800';
      case 'Senior Team Leader': return 'from-emerald-600 to-teal-700 text-white border-emerald-600';
      case 'Team Leader': return 'from-green-600 to-emerald-700 text-white border-green-600';
      case 'Advisor': return 'from-amber-600 to-orange-700 text-white border-amber-600';
      default: return 'from-slate-700 to-slate-800 text-white border-slate-600';
    }
  };

  return (
    <div className="flex flex-col items-center shrink-0">
      <div
        data-tree-match={isMatch ? 'true' : undefined}
        className={`bg-white p-5 rounded-2xl border transition-all w-72 shadow-md relative z-10 space-y-3 ${
          isMatch
            ? 'border-[#C6A15B] ring-4 ring-[#C6A15B]/40'
            : 'border-[#0B4F3C]/20 hover:border-[#0B4F3C]/50'
        }`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-[#0B4F3C] text-white flex items-center justify-center font-bold text-sm shadow-md shrink-0">
              {node.name.charAt(0)}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h4 className="font-serif font-bold text-sm text-[#171A18] leading-none truncate max-w-[10rem]">{node.name}</h4>
                {node.legNumber ? (
                  <span className="px-1.5 py-0.5 rounded text-[8.5px] font-extrabold uppercase bg-[#E8F0EC] text-[#0B4F3C] border border-[#0B4F3C]/30">
                    Leg #{node.legNumber}
                  </span>
                ) : null}
              </div>
              <p className="text-[10px] text-[#0B4F3C] font-mono font-bold mt-1">{node.employeeCode}</p>
            </div>
          </div>
          {node.children && node.children.length > 0 && (
            <button
              type="button"
              onClick={() => setIsExpanded(!isExpanded)}
              className="p-1 rounded-lg bg-[#E8F0EC] text-[#0B4F3C] hover:bg-[#0B4F3C] hover:text-white transition-colors cursor-pointer shrink-0"
            >
              {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold bg-gradient-to-r ${getRankColor(node.currentRank)} border truncate`}>
            <Award className="w-3 h-3 inline mr-1" />
            {node.currentRank}
          </span>
          <span className={`text-xs font-extrabold shrink-0 ${node.qualified === false ? 'text-amber-700' : 'text-[#0B4F3C]'}`}>
            {node.qualified === false
              ? '0% (Needs 1 sale)'
              : node.turnoverRate && node.turnoverRate > 0
                ? `${node.effectiveRate ?? 20}% + ${node.turnoverRate}% Royalty`
                : `${node.effectiveRate ?? node.commissionPercent}% Comm`}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#0B4F3C]/15 text-center text-[10px]">
          <div className="bg-[#E8F0EC] p-1.5 rounded-lg border border-[#0B4F3C]/20">
            <p className="text-[#171A18]/70 font-semibold text-[9px]">Self Sales</p>
            <p className="font-bold text-[#171A18] text-xs mt-0.5">{node.selfSalesCount}</p>
          </div>
          <div className="bg-[#E8F0EC] p-1.5 rounded-lg border border-[#0B4F3C]/20">
            <p className="text-[#171A18]/70 font-semibold text-[9px]">Team Sales</p>
            <p className="font-bold text-[#0B4F3C] text-xs mt-0.5">{node.teamSalesCount}</p>
          </div>
          <div className="bg-[#E8F0EC] p-1.5 rounded-lg border border-[#0B4F3C]/20">
            <p className="text-[#171A18]/70 font-semibold text-[9px]">Active Legs</p>
            <p className="font-bold text-[#0B4F3C] text-xs mt-0.5">{node.activeLegsCount}</p>
          </div>
        </div>

        <div className="pt-2 border-t border-[#0B4F3C]/10 flex items-center justify-between gap-2 text-[9.5px] text-[#171A18]/75">
          {node.qualified === false ? (
            <span className="font-semibold text-amber-700">Unqualified · Sell 1 plot to activate</span>
          ) : node.nextRank ? (
            <span className="truncate">
              Next: <strong className="text-[#0B4F3C]">{node.nextRank.rank}</strong> ({node.nextRank.requiredPlots} plots
              {node.nextRank.requiredSalesDirectors > 0 ? ` + ${node.nextRank.requiredSalesDirectors} SD` : ''}
              {node.nextRank.timeLimitDays ? ` / ${node.nextRank.timeLimitDays}d` : ''})
            </span>
          ) : (
            <span className="font-semibold text-[#8C6A2F]">Top Rank · {node.salesDirectorCount ?? 0} SD in team</span>
          )}
        </div>
      </div>

      {isExpanded && node.children && node.children.length > 0 && (
        <div className="w-0.5 h-6 bg-[#0B4F3C]/30" />
      )}

      {isExpanded && node.children && node.children.length > 0 && (
        <div className="flex gap-8 relative pt-4 before:content-[''] before:absolute before:top-0 before:left-1/2 before:-translate-x-1/2 before:w-[calc(100%-18rem)] before:h-0.5 before:bg-[#0B4F3C]/30">
          {node.children.map((child) => (
            <div
              key={child.id}
              className="relative before:content-[''] before:absolute before:-top-4 before:left-1/2 before:-translate-x-1/2 before:w-0.5 before:h-4 before:bg-[#0B4F3C]/30"
            >
              <TreeNodeCard node={child} level={level + 1} query={query} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const MLMTreeVisualizer: React.FC<MLMTreeVisualizerProps> = ({ treeData, highlightQuery = '' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const query = highlightQuery.trim().toLowerCase();

  useEffect(() => {
    if (!query) return;
    const first = containerRef.current?.querySelector('[data-tree-match="true"]');
    first?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
  }, [query, treeData]);

  return (
    <div ref={containerRef} className="w-full min-w-0 max-w-full overflow-x-auto overflow-y-visible rounded-2xl border border-[#0B4F3C]/15 bg-[#FDFCF0] shadow-inner">
      <div className="inline-block min-w-full p-6 md:p-8 align-top">
        <div className="flex w-max min-w-full justify-center">
          {treeData ? (
            <TreeNodeCard node={treeData} level={0} query={query} />
          ) : (
            <p className="text-[#171A18]/70 font-bold">Loading MLM Tree structure...</p>
          )}
        </div>
      </div>
    </div>
  );
};
