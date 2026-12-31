import React, { useState, useEffect, useRef } from 'react';
import { useIndicators } from '../hooks/useIndicators';
import { TemplateManager, ChartTemplate } from '../services/TemplateManager';
import { Search, Star, Trash2, Settings, Plus, X, Sparkles, Check } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { GestureManager } from '../services/GestureManager';

interface IndicatorBottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
}

export const IndicatorBottomSheet: React.FC<IndicatorBottomSheetProps> = ({ isOpen, onClose }) => {
  const {
    activeIndicators,
    favorites,
    filteredIndicators,
    searchQuery,
    setSearchQuery,
    addIndicator,
    applyTemplate,
    removeIndicator,
    toggleFavorite,
    setParams,
  } = useIndicators();

  const [sheetMode, setSheetMode] = useState<'indicators' | 'templates'>('indicators');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [paramInput, setParamInput] = useState<string>('');
  const [paramError, setParamError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<ChartTemplate[]>([]);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const categories = ['all', 'favorites', 'Trend', 'Oscillators', 'Volume', 'Volatility'];

  useEffect(() => {
    const handleTemplatesChange = (tpls: ChartTemplate[]) => {
      setTemplates(tpls);
    };
    TemplateManager.getInstance().registerListener(handleTemplatesChange);
    const openTemplatesListener = () => setSheetMode('templates');
    const openIndicatorsListener = () => setSheetMode('indicators');
    window.addEventListener('OPEN_INDICATORS_TEMPLATE_TAB', openTemplatesListener);
    window.addEventListener('OPEN_INDICATORS_TAB', openIndicatorsListener);
    return () => {
      TemplateManager.getInstance().unregisterListener(handleTemplatesChange);
      window.removeEventListener('OPEN_INDICATORS_TEMPLATE_TAB', openTemplatesListener);
      window.removeEventListener('OPEN_INDICATORS_TAB', openIndicatorsListener);
    };
  }, []);

  const displayedIndicators = filteredIndicators.filter((ind) => {
    if (activeCategory === 'all') return true;
    if (activeCategory === 'favorites') return favorites.includes(ind.type);
    return ind.category === activeCategory;
  });

  const handleEditClick = (id: string, currentParams: any) => {
    setEditingId(id);
    setParamError(null);
    setParamInput(JSON.stringify(currentParams || []));
  };

  const handleSaveParams = (id: string) => {
    const raw = paramInput.trim();
    if (!raw) {
      setParamError('Enter at least one numeric parameter (e.g. 14 or [14, 20]).');
      return;
    }

    let parsed: unknown;
    try {
      parsed = raw.startsWith('[')
        ? JSON.parse(raw)
        : raw.split(',').map((s) => Number(s.trim()));
    } catch {
      setParamError('Invalid format. Use numbers like 14, 20 or [14, 20].');
      return;
    }

    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v <= 0)) {
      setParamError('Parameters must be positive numbers (e.g. 14, 20).');
      return;
    }

    setParamError(null);
    setParams(id, parsed);
    setEditingId(null);
  };

  const handleSaveTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTemplateName.trim();
    if (!trimmed) return;
    if (activeIndicators.length === 0) {
      setTemplateNotice('Add at least one indicator first.');
      setTimeout(() => setTemplateNotice(null), 3000);
      return;
    }
    const serialized = activeIndicators.map((i) => ({
      type: i.type,
      params: i.params,
      visible: i.visible,
    }));
    TemplateManager.getInstance().saveTemplate(trimmed, serialized, 'candle_solid', {});
    setNewTemplateName('');
    setTemplateNotice('Template saved.');
    setTimeout(() => setTemplateNotice(null), 2500);
  };

  const handleApplyTemplate = (tpl: ChartTemplate) => {
    applyTemplate(tpl.indicators || []);
    setTemplateNotice(`Applied "${tpl.name}".`);
    setTimeout(() => setTemplateNotice(null), 2500);
  };

  const handleDeleteTemplate = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    TemplateManager.getInstance().deleteTemplate(id);
  };

  // Register swipe-down listener
  useEffect(() => {
    if (isOpen && sheetRef.current) {
      const cleanup = GestureManager.getInstance().registerSwipeDown(sheetRef.current, onClose, 80);
      return cleanup;
    }
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[260] flex items-end justify-center select-none">
        {/* Click outside backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0"
        />

        {/* Sliding Panel */}
        <motion.div
          ref={sheetRef}
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 25, stiffness: 220 }}
          className="w-full max-w-md bg-[#141922] border-t border-white/10 rounded-t-[2rem] p-6 max-h-[85vh] flex flex-col z-[270] shadow-[0_-8px_32px_rgba(0,0,0,0.5)] overflow-hidden"
          style={{ paddingBottom: 'calc(var(--safe-bottom) + 24px)' }}
        >
          {/* Draggable Drag-Indicator Handle & Header */}
          <div data-sheet-drag-handle="true" className="flex-shrink-0 touch-none">
            <div className="w-12 h-1.5 bg-white/15 rounded-full mx-auto mb-5 cursor-grab active:cursor-grabbing" />

            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-lg font-black italic uppercase tracking-tight text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-red-500" />
                  {sheetMode === 'templates' ? 'Saved Templates' : 'Technical Indicators'}
                </h3>
                <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest mt-0.5">
                  {sheetMode === 'templates' ? 'Save & switch chart setups' : 'Optimize overlays & market trends'}
                </p>
              </div>
              <button
                onClick={onClose}
                className="p-2 bg-white/5 rounded-full hover:bg-white/10 active:scale-95 transition-all"
              >
                <X className="w-4 h-4 text-gray-400" />
              </button>
            </div>
          </div>

          {/* Indicators / Templates Mode Switcher */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-black/40 border border-white/10 rounded-2xl mb-3 flex-shrink-0">
            <button
              type="button"
              onClick={() => setSheetMode('indicators')}
              className={`py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${
                sheetMode === 'indicators'
                  ? 'bg-red-600 text-white shadow-lg shadow-red-900/20'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Indicators ({activeIndicators.length})
            </button>
            <button
              type="button"
              onClick={() => setSheetMode('templates')}
              className={`py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${
                sheetMode === 'templates'
                  ? 'bg-red-600 text-white shadow-lg shadow-red-900/20'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Templates ({templates.length})
            </button>
          </div>

          {sheetMode === 'indicators' ? (
            <>
              {/* Search bar */}
              <div className="relative mb-3 flex-shrink-0">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                <input
                  type="text"
                  placeholder="Search indicators (e.g. RSI, EMA)..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-2xl py-3.5 pl-10 pr-4 text-xs font-bold outline-none focus:border-red-500/50 focus:bg-black/60 transition-all placeholder:text-gray-600 text-white"
                />
              </div>

              {/* Categories Tab scrolling */}
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-3 mb-2 flex-shrink-0">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setActiveCategory(cat)}
                    className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap border ${
                      activeCategory === cat
                        ? 'bg-red-600 border-red-500 text-white shadow-lg shadow-red-900/20'
                        : 'bg-[#0b0e14]/50 border-white/5 text-gray-500 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {cat === 'all' && 'All'}
                    {cat === 'favorites' && '★ Favorites'}
                    {cat !== 'all' && cat !== 'favorites' && cat}
                  </button>
                ))}
              </div>

              {/* Active Indicators container */}
              {activeIndicators.length > 0 && (
                <div className="mb-4 space-y-2 bg-[#0b0e14]/50 border border-white/5 rounded-2xl p-3 flex-shrink-0">
                  <span className="text-[9px] font-black uppercase tracking-widest text-red-500 block px-1">
                    Active ({activeIndicators.length})
                  </span>
                  <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto no-scrollbar overscroll-y-contain touch-pan-y">
                    {activeIndicators.map((ind) => (
                      <div
                        key={ind.id}
                        className="bg-[#141922] border border-white/5 rounded-xl p-3 flex flex-col gap-2 transition-all"
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-xs font-black text-white uppercase">{ind.type}</p>
                            <p className="text-[9px] font-bold text-gray-500 uppercase">{ind.name}</p>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleEditClick(ind.id, ind.params)}
                              className="p-2 hover:bg-white/5 text-gray-400 hover:text-white rounded-lg transition-all"
                              title="Edit Parameters"
                            >
                              <Settings className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => removeIndicator(ind.id)}
                              className="p-2 hover:bg-red-500/10 text-red-500 rounded-lg transition-all"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {editingId === ind.id && (
                          <div className="space-y-2 border-t border-white/5 pt-2 animate-in fade-in duration-100">
                            <p className="text-[8px] font-bold text-gray-500 uppercase">
                              Values (e.g. 14, 20 or [14, 20]):
                            </p>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={paramInput}
                                onChange={(e) => {
                                  setParamInput(e.target.value);
                                  if (paramError) setParamError(null);
                                }}
                                className="flex-1 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1 text-[11px] font-mono font-bold outline-none focus:border-red-500/50 text-white"
                              />
                              <button
                                onClick={() => handleSaveParams(ind.id)}
                                className="px-3 bg-red-600 rounded-lg text-[9px] font-black uppercase text-white shadow-lg shadow-red-600/10"
                              >
                                Apply
                              </button>
                            </div>
                            {paramError && (
                              <p className="text-[9px] font-semibold text-red-400">{paramError}</p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Available Indicators scrolling content */}
              <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar overscroll-y-contain touch-pan-y space-y-2 pb-8">
                {displayedIndicators.length > 0 ? (
                  displayedIndicators.map((meta) => {
                    const isFav = favorites.includes(meta.type);
                    return (
                      <div
                        key={meta.type}
                        className="bg-[#0b0e14]/45 border border-white/5 rounded-2xl p-4 flex items-center justify-between group active:bg-white/[0.02] transition-all"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="text-xs font-black text-white uppercase">{meta.type}</p>
                            <span className="text-[8px] font-black px-1.5 py-0.5 rounded bg-white/5 text-gray-500 uppercase">
                              {meta.category}
                            </span>
                          </div>
                          <p className="text-[10px] font-bold text-gray-400 mt-0.5">{meta.name}</p>
                        </div>

                        <div className="flex gap-2">
                          <button
                            onClick={() => toggleFavorite(meta.type)}
                            className={`p-2 rounded-xl border transition-all ${
                              isFav
                                ? 'bg-amber-500/10 border-amber-500/20 text-amber-500'
                                : 'bg-white/5 border-white/5 text-gray-600 hover:text-amber-500 hover:border-amber-500/20'
                            }`}
                          >
                            <Star className="w-4 h-4 fill-current" />
                          </button>
                          <button
                            onClick={() => addIndicator(meta.type)}
                            className="p-2 bg-red-600 hover:bg-red-700 rounded-xl border border-red-500 text-white active:scale-95 transition-all"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center opacity-30">
                    <Search className="w-10 h-10 text-gray-500 mb-2" />
                    <p className="text-xs font-black text-white uppercase tracking-wider">
                      No indicators found
                    </p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Save Current Indicators Template Form */}
              <form
                onSubmit={handleSaveTemplate}
                className="bg-[#0b0e14]/70 border border-white/10 rounded-2xl p-3.5 space-y-2 mb-3 flex-shrink-0"
              >
                <span className="text-[9px] font-black uppercase tracking-widest text-red-500 block">
                  Save Active Indicators
                </span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Template name..."
                    value={newTemplateName}
                    onChange={(e) => setNewTemplateName(e.target.value)}
                    className="flex-1 bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:border-red-500/50 text-white placeholder:text-gray-600"
                  />
                  <button
                    type="submit"
                    disabled={activeIndicators.length === 0 || !newTemplateName.trim()}
                    className="px-3.5 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white rounded-xl text-[10px] font-black uppercase transition-all flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>
                <p className="text-[9px] font-bold text-gray-500 uppercase truncate">
                  Active:{' '}
                  {activeIndicators.length > 0
                    ? activeIndicators
                        .map((i) =>
                          Array.isArray(i.params) && i.params.length > 0
                            ? `${i.type}(${i.params.join(',')})`
                            : i.type
                        )
                        .join(', ')
                    : 'None'}
                </p>
                {templateNotice && (
                  <p className="text-[10px] font-bold text-amber-400 flex items-center gap-1">
                    <Check className="w-3 h-3" />
                    {templateNotice}
                  </p>
                )}
              </form>

              {/* Saved & Preset Templates List */}
              <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar overscroll-y-contain touch-pan-y space-y-2 pb-8">
                {templates.map((tpl) => {
                  const isCustom = tpl.id.startsWith('tpl_');
                  return (
                    <div
                      key={tpl.id}
                      onClick={() => handleApplyTemplate(tpl)}
                      className="bg-[#0b0e14]/55 hover:bg-[#1a2130] border border-white/5 rounded-2xl p-3.5 flex items-center justify-between gap-2 cursor-pointer transition-all"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-black text-white uppercase truncate">{tpl.name}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {(tpl.indicators || []).map((ind: any, idx: number) => {
                            const label =
                              typeof ind === 'string'
                                ? ind
                                : `${ind?.type || ''}${
                                    Array.isArray(ind?.params) && ind.params.length > 0
                                      ? `(${ind.params.join(',')})`
                                      : ''
                                  }`;
                            return (
                              <span
                                key={idx}
                                className="text-[8px] font-black px-1.5 py-0.5 rounded bg-white/5 text-gray-400 uppercase"
                              >
                                {label}
                              </span>
                            );
                          })}
                          {isCustom && (
                            <span className="text-[8px] font-black px-1.5 py-0.5 rounded bg-red-600/15 text-red-400 uppercase">
                              Custom
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <span className="px-2.5 py-1 rounded-lg bg-red-600/15 text-red-400 text-[9px] font-black uppercase">
                          Apply
                        </span>
                        {isCustom && (
                          <button
                            type="button"
                            onClick={(e) => handleDeleteTemplate(tpl.id, e)}
                            className="p-2 bg-red-600/10 hover:bg-red-600/20 text-red-500 rounded-xl transition-all"
                            title="Delete template"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
export default IndicatorBottomSheet;
