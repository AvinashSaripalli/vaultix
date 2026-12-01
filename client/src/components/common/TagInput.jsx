import { useState, useRef, useEffect, useMemo } from 'react';
import { useSelector } from 'react-redux';
import { X, Plus, Tag as TagIcon, Check, ChevronDown, Sparkles, Globe } from 'lucide-react';
import {
  DEPARTMENT_TAG_GROUPS,
  ALL_DEPARTMENT_TAGS,
  getDefaultDepartmentForType,
  getQuickSuggestedTagsForType,
  getTagsForUrl,
  getSmartSuggestedTags,
} from '../../utils/departmentTags';

function TagInput({
  tags = [],
  setTags,
  onChange,
  itemType,
  title = '',
  url = '',
  login = '',
  folderName = '',
  suggestions: externalSuggestions,
  isEdit = false,
  autoFillEnabled = true,
}) {
  const [input, setInput] = useState('');
  const [openDropdown, setOpenDropdown] = useState(false);
  const [autoTagEnabled, setAutoTagEnabled] = useState(() => !isEdit && autoFillEnabled);
  const [activeTab, setActiveTab] = useState(() =>
    getDefaultDepartmentForType(itemType)
  );
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const handleTagsChange = setTags || onChange;

  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const handleTagsChangeRef = useRef(handleTagsChange);
  handleTagsChangeRef.current = handleTagsChange;

  // Track which tags were added by auto-fill vs manually dismissed by the user
  const autoAppliedRef = useRef(new Set());
  const dismissedRef = useRef(new Set());

  // Retrieve existing passwords from the user's vaults for memory & domain matching
  const existingVaultItems = useSelector((state) => {
    const v1 = state.vault?.passwords || [];
    const v2 = state.myVault?.passwords || [];
    return [...v1, ...v2];
  });

  const existingVaultTags = useMemo(() => {
    const set = new Set();
    existingVaultItems.forEach((item) => {
      (item.tags || []).forEach((t) => {
        const name = typeof t === 'string' ? t : t?.tag?.name;
        if (name && name.trim()) set.add(name.trim());
      });
    });
    return Array.from(set);
  }, [existingVaultItems]);

  // URL-based tag intelligence
  const urlMatch = useMemo(() => {
    return getTagsForUrl(url, existingVaultItems);
  }, [url, existingVaultItems]);

  // Multi-signal context-aware tag intelligence (Title, URL, Login, State Heuristics, Vault Memory)
  const smartAnalysis = useMemo(() => {
    return getSmartSuggestedTags({
      title,
      url,
      login,
      folderName,
      itemType,
      existingVaultItems,
    });
  }, [title, url, login, folderName, itemType, existingVaultItems]);

  // Debounced auto-fill of high-confidence tags based on Title and URL
  const autoFillKey = smartAnalysis.autoFillTags.join('|');
  useEffect(() => {
    if (!autoTagEnabled) return;

    const timer = setTimeout(() => {
      const currentTags = tagsRef.current || [];
      const prevAutoSet = autoAppliedRef.current;

      // Preserve user-added or pre-existing tags; only swap previously auto-applied tags
      const preservedTags = currentTags.filter(
        (t) => !prevAutoSet.has(t.toLowerCase())
      );
      const preservedLower = new Set(preservedTags.map((t) => t.toLowerCase()));

      const candidateAutoTags = smartAnalysis.autoFillTags.filter(
        (t) => !dismissedRef.current.has(t.toLowerCase())
      );

      const nextAutoSet = new Set();
      const addedAutoTags = [];
      for (const tag of candidateAutoTags) {
        const lower = tag.toLowerCase();
        if (!preservedLower.has(lower)) {
          addedAutoTags.push(tag);
          nextAutoSet.add(lower);
        }
      }

      const nextTags = [...preservedTags, ...addedAutoTags];
      const changed =
        nextTags.length !== currentTags.length ||
        nextTags.some((t, i) => t !== currentTags[i]);

      autoAppliedRef.current = nextAutoSet;
      if (changed) {
        handleTagsChangeRef.current?.(nextTags);
      }
    }, 280);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFillKey, autoTagEnabled]);

  // Tags suggested by smart engine that aren't already selected
  const unappliedSmartTags = useMemo(() => {
    return smartAnalysis.allSuggestions.filter(
      (s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase())
    );
  }, [smartAnalysis.allSuggestions, tags]);

  // Align category tab with smart suggestions, URL match or itemType
  useEffect(() => {
    if (smartAnalysis.allSuggestions.length > 0) {
      setActiveTab('smart');
    } else if (urlMatch.tags.length > 0) {
      setActiveTab('url_match');
    } else if (itemType) {
      setActiveTab(getDefaultDepartmentForType(itemType));
    }
  }, [smartAnalysis.allSuggestions.length, urlMatch.domain, itemType]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpenDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const addTag = (value) => {
    const clean = value.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    dismissedRef.current.delete(lower);
    autoAppliedRef.current.delete(lower);
    if (tags.some((t) => t.toLowerCase() === lower)) {
      setInput('');
      return;
    }
    handleTagsChange?.([...tags, clean]);
    setInput('');
  };

  const removeTag = (tag) => {
    const lower = tag.toLowerCase();
    dismissedRef.current.add(lower);
    autoAppliedRef.current.delete(lower);
    handleTagsChange?.(tags.filter((t) => t !== tag));
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTag(input);
    } else if (e.key === 'Backspace' && !input && tags.length > 0) {
      removeTag(tags[tags.length - 1]);
    } else if (e.key === 'Escape') {
      setOpenDropdown(false);
    }
  };

  // Quick suggestions line: prefer URL match tags when available, otherwise itemType smart tags
  const topQuickSuggestions = useMemo(() => {
    if (urlMatch.tags.length > 0) {
      return urlMatch.tags
        .filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()))
        .slice(0, 5);
    }
    const smartList = getQuickSuggestedTagsForType(itemType);
    return smartList
      .filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()))
      .slice(0, 5);
  }, [urlMatch, itemType, tags]);

  // Combined master list of suggestions for search and browsing
  const masterSuggestions = useMemo(() => {
    const combined = [
      ...smartAnalysis.allSuggestions,
      ...urlMatch.tags,
      ...existingVaultTags,
      ...(externalSuggestions || ALL_DEPARTMENT_TAGS),
    ];
    return Array.from(new Set(combined));
  }, [smartAnalysis.allSuggestions, urlMatch.tags, existingVaultTags, externalSuggestions]);

  // Filtered list when user is typing in the search box
  const searchResults = useMemo(() => {
    if (!input.trim()) return [];
    return masterSuggestions.filter((s) =>
      s.toLowerCase().includes(input.toLowerCase().trim())
    );
  }, [input, masterSuggestions]);

  // Tags for the active tab inside the popover
  const currentTabTags = useMemo(() => {
    if (activeTab === 'smart') {
      return smartAnalysis.allSuggestions;
    }
    if (activeTab === 'url_match' && urlMatch.tags.length > 0) {
      return urlMatch.tags;
    }
    if (activeTab === 'vault') {
      return existingVaultTags.length > 0 ? existingVaultTags : masterSuggestions.slice(0, 15);
    }
    if (activeTab === 'all') {
      return masterSuggestions;
    }
    const group = DEPARTMENT_TAG_GROUPS.find((g) => g.id === activeTab);
    return group ? group.tags : masterSuggestions;
  }, [activeTab, smartAnalysis.allSuggestions, urlMatch, existingVaultTags, masterSuggestions]);

  const hasTypedExactMatch = tags.some((t) => t.toLowerCase() === input.trim().toLowerCase());

  return (
    <div ref={containerRef} className="space-y-1.5">
      {/* Clean Tag Input Container */}
      <div className="relative">
        <div
          onClick={() => inputRef.current?.focus()}
          className="flex flex-wrap items-center gap-1.5 border border-slate-300 bg-white rounded-xl px-3 py-2 min-h-[46px] focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-100 dark:border-slate-600 dark:bg-slate-700/80 dark:focus-within:ring-indigo-900/30 transition cursor-text"
        >
          {/* Selected Tag Badges */}
          {tags.map((tag) => {
            const isAuto = autoAppliedRef.current.has(tag.toLowerCase());
            return (
              <span
                key={tag}
                title={isAuto ? 'Auto-tagged from Title/URL — click × to remove' : undefined}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 text-xs font-medium border border-indigo-200/80 dark:border-indigo-800"
              >
                {isAuto ? (
                  <Sparkles size={11} className="text-amber-500 dark:text-amber-400 shrink-0" />
                ) : (
                  <TagIcon size={11} className="text-indigo-500 dark:text-indigo-400 shrink-0" />
                )}
                <span className="truncate max-w-[200px]">{tag}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeTag(tag);
                  }}
                  aria-label={`Remove tag ${tag}`}
                  className="hover:bg-indigo-200 dark:hover:bg-indigo-800 text-indigo-600 dark:text-indigo-300 rounded-full p-0.5 transition"
                >
                  <X size={12} />
                </button>
              </span>
            );
          })}

          {/* Text Input */}
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setOpenDropdown(true);
            }}
            onFocus={() => setOpenDropdown(true)}
            onKeyDown={handleKeyDown}
            placeholder={tags.length === 0 ? 'Type to add or search tags...' : 'Add more...'}
            className="flex-1 min-w-[130px] border-none outline-none text-sm bg-transparent py-1 text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
          />

          {/* Auto-tag Toggle Button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAutoTagEnabled((prev) => {
                if (prev) {
                  autoAppliedRef.current = new Set();
                }
                return !prev;
              });
            }}
            className={`text-[11px] font-semibold px-2 py-1 rounded-md transition flex items-center gap-1 select-none ${
              autoTagEnabled
                ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800'
                : 'text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title={
              autoTagEnabled
                ? 'Auto-tagging from Title & URL is ON (click to pause)'
                : 'Auto-tag based on Title & URL (click to enable)'
            }
          >
            <Sparkles size={11} className={autoTagEnabled ? 'text-amber-500' : 'text-slate-400'} />
            <span>Auto</span>
          </button>

          {/* Suggestions Dropdown Trigger Button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setOpenDropdown((prev) => !prev);
            }}
            className="text-xs font-medium text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-1 select-none"
            title="Browse tag suggestions"
          >
            <span>Browse</span>
            <ChevronDown size={13} className={`transition-transform duration-200 ${openDropdown ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {/* Floating Popover Dropdown (Clean, Zero Form Clutter) */}
        {openDropdown && (
          <div className="absolute z-50 left-0 right-0 mt-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden animate-in fade-in-50 zoom-in-95 duration-100">
            {/* When typing a custom tag */}
            {input.trim() ? (
              <div className="p-2 space-y-1">
                {!hasTypedExactMatch && (
                  <button
                    type="button"
                    onClick={() => {
                      addTag(input);
                      setOpenDropdown(false);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-semibold rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition flex items-center justify-between"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Plus size={13} className="shrink-0" />
                      Create tag <strong className="underline font-bold">"{input.trim()}"</strong>
                    </span>
                    <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-indigo-200 dark:bg-indigo-800 text-indigo-800 dark:text-indigo-200">Enter ↵</span>
                  </button>
                )}

                {searchResults.length > 0 && (
                  <div className="pt-1.5">
                    <p className="px-3 py-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                      Matching Tags
                    </p>
                    <div className="max-h-48 overflow-y-auto space-y-0.5">
                      {searchResults.map((s) => {
                        const isAdded = tags.some((t) => t.toLowerCase() === s.toLowerCase());
                        return (
                          <button
                            key={s}
                            type="button"
                            onClick={() => (isAdded ? removeTag(s) : addTag(s))}
                            className={`w-full text-left px-3 py-2 text-xs rounded-lg transition flex items-center justify-between ${
                              isAdded
                                ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60'
                            }`}
                          >
                            <span>{s}</span>
                            {isAdded ? (
                              <Check size={13} className="text-indigo-600 dark:text-indigo-400" />
                            ) : (
                              <Plus size={13} className="text-slate-400" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* When browsing by category / department inside the popover */
              <div>
                {/* Sleek Tabs Header (No ugly horizontal scrollbar) */}
                <div className="flex items-center gap-1 p-2 bg-slate-50/80 dark:bg-slate-900/40 border-b border-slate-100 dark:border-slate-700 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                  {smartAnalysis.allSuggestions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('smart')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition flex items-center gap-1.5 ${
                        activeTab === 'smart'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/40'
                      }`}
                    >
                      <Sparkles size={11} className={activeTab === 'smart' ? 'text-amber-300' : 'text-amber-500'} />
                      <span>Smart ({smartAnalysis.allSuggestions.length})</span>
                    </button>
                  )}
                  {urlMatch.tags.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('url_match')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition flex items-center gap-1 ${
                        activeTab === 'url_match'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100'
                      }`}
                    >
                      <Globe size={11} />
                      <span>{urlMatch.domain}</span>
                    </button>
                  )}
                  {existingVaultTags.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('vault')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                        activeTab === 'vault'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      ★ Vault Tags
                    </button>
                  )}
                  {DEPARTMENT_TAG_GROUPS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setActiveTab(g.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                        activeTab === g.id
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {g.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setActiveTab('all')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                      activeTab === 'all'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    All
                  </button>
                </div>

                {/* Tags Grid inside Popover */}
                <div className="p-2.5 max-h-48 overflow-y-auto">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {currentTabTags.map((tag) => {
                      const isAdded = tags.some((t) => t.toLowerCase() === tag.toLowerCase());
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => (isAdded ? removeTag(tag) : addTag(tag))}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                            isAdded
                              ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700'
                              : 'bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-300 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-950 dark:hover:text-indigo-300'
                          }`}
                        >
                          {isAdded ? (
                            <Check size={11} className="text-indigo-600 dark:text-indigo-400" />
                          ) : (
                            <Plus size={11} className="text-slate-400" />
                          )}
                          <span>{tag}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Smart Suggested Chips (Title, URL, State & Vault Memory Intelligence) */}
      {unappliedSmartTags.length > 0 && !openDropdown && (
        <div className="flex items-center gap-1.5 flex-wrap pt-1 text-xs">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider shrink-0">
            <Sparkles size={12} className="text-amber-500 shrink-0" />
            {smartAnalysis.state ? `Smart Suggestions (${smartAnalysis.state}):` : 'Smart Suggestions:'}
          </span>

          {unappliedSmartTags.slice(0, 7).map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => addTag(tag)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/90 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/80 dark:text-indigo-300 dark:border-indigo-800/80 transition-all transform hover:-translate-y-0.5 active:translate-y-0 shadow-xs cursor-pointer"
              title={`Add tag "${tag}"`}
            >
              <Plus size={11} className="text-indigo-500 dark:text-indigo-400" />
              <span>{tag}</span>
            </button>
          ))}

          {unappliedSmartTags.length > 7 && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('smart');
                setOpenDropdown(true);
              }}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-semibold ml-0.5 cursor-pointer"
            >
              +{unappliedSmartTags.length - 7} more ▾
            </button>
          )}
        </div>
      )}

      {/* Fallback general quick suggestions when no smart tags are active */}
      {unappliedSmartTags.length === 0 && topQuickSuggestions.length > 0 && !openDropdown && (
        <div className="flex items-center gap-1.5 flex-wrap pt-0.5 text-xs text-slate-500 dark:text-slate-400">
          {urlMatch.tags.length > 0 ? (
            <span className="flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 uppercase tracking-wide">
              <Globe size={11} className="text-indigo-500 shrink-0" /> For {urlMatch.domain}:
            </span>
          ) : (
            <span className="flex items-center gap-1 text-[11px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wide">
              <Sparkles size={11} className="text-amber-500 shrink-0" /> Suggested:
            </span>
          )}

          {topQuickSuggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => addTag(tag)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition text-xs font-normal border cursor-pointer ${
                urlMatch.tags.length > 0
                  ? 'bg-indigo-50/80 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/80 hover:bg-indigo-100 hover:text-indigo-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-transparent hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-950 dark:hover:text-indigo-300 hover:border-indigo-300'
              }`}
            >
              <Plus size={10} className={urlMatch.tags.length > 0 ? 'text-indigo-500' : 'text-slate-400'} />
              <span>{tag}</span>
            </button>
          ))}

          <button
            type="button"
            onClick={() => setOpenDropdown(true)}
            className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-medium ml-1 cursor-pointer"
          >
            More ▾
          </button>
        </div>
      )}
    </div>
  );
}

export default TagInput;
