import React, { useState, useMemo } from 'react';
import { Search, FolderPlus, Radar, Zap, CheckCircle2 } from 'lucide-react';
import { GameItem } from '../types';

interface Props {
  games: GameItem[];
  onSelectGame: (game: GameItem) => void;
  onAddCustomGame: (game: GameItem) => void;
  onScanComplete: (foundExes: string[]) => void;
}

export const GamesDashboard: React.FC<Props> = ({
  games,
  onSelectGame,
  onAddCustomGame,
  onScanComplete,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('ALL');
  const [scanning, setScanning] = useState(false);

  const categories = useMemo(() => {
    const set = new Set<string>(['ALL']);
    games.forEach((g) => set.add(g.category.toUpperCase()));
    return Array.from(set);
  }, [games]);

  const filteredGames = useMemo(() => {
    return games.filter((g) => {
      const matchesCat = category === 'ALL' || g.category.toUpperCase() === category;
      const matchesSearch =
        g.name.toLowerCase().includes(query.toLowerCase()) ||
        g.executables.some((e) => e.toLowerCase().includes(query.toLowerCase()));
      return matchesCat && matchesSearch;
    });
  }, [games, query, category]);

  const handleAutoScan = async () => {
    setScanning(true);
    try {
      const allExes = games.flatMap((g) => g.executables);
      const res = await window.soprAPI.scanInstalledGames(allExes);
      onScanComplete(res.found || []);
    } catch {
      // ignore if dev host
    } finally {
      setScanning(false);
    }
  };

  const handleAddCustom = async () => {
    const picked = await window.soprAPI.pickCustomExe();
    if (!picked) return;
    const cleanTitle = picked.exeName.replace(/\.exe$/i, '');
    onAddCustomGame({
      id: `custom-${Date.now()}`,
      name: cleanTitle,
      category: 'Custom',
      icon_url: '',
      executables: [picked.exeName],
      enabled: true,
      installed: true,
      custom: true,
    });
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div className="relative flex-1 min-w-[260px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search games or .exe executable..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-900/90 border border-slate-800 text-sm text-white focus:border-cyan-400 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleAutoScan}
            disabled={scanning}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 flex items-center gap-2 transition"
          >
            <Radar className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning Drives...' : 'Auto-Scan Installed'}
          </button>

          <button
            onClick={handleAddCustom}
            className="px-4 py-2.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-xs font-semibold text-cyan-300 flex items-center gap-2 transition"
          >
            <FolderPlus className="w-4 h-4" />
            Add Custom Game (.exe)
          </button>
        </div>
      </div>

      {/* Category Pills */}
      <div className="flex items-center gap-2 mb-5 overflow-x-auto pb-1">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setCategory(cat)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold tracking-wider transition ${
              category === cat
                ? 'bg-cyan-500 text-slate-950 shadow-neon'
                : 'bg-slate-900/80 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Game Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 overflow-y-auto pr-1">
        {filteredGames.map((game) => (
          <div
            key={game.id}
            onClick={() => onSelectGame(game)}
            className="group glass-card rounded-2xl p-4 cursor-pointer hover:border-cyan-400/70 transition-all duration-200 flex flex-col justify-between relative overflow-hidden"
          >
            {game.installed && (
              <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-bold flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> INSTALLED
              </span>
            )}

            <div className="flex items-center gap-3.5 mb-4">
              <div className="w-12 h-12 rounded-xl bg-slate-800/90 border border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
                {game.icon_url ? (
                  <img src={game.icon_url} alt={game.name} className="w-9 h-9 object-contain" />
                ) : (
                  <Zap className="w-6 h-6 text-cyan-400" />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-white text-sm truncate group-hover:text-cyan-300 transition">
                  {game.name}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">{game.category}</p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-800/70">
              <span className="text-[11px] font-mono text-slate-500 truncate max-w-[130px]">
                {game.executables[0]}
              </span>
              <span className="text-xs font-bold text-cyan-400 group-hover:translate-x-0.5 transition flex items-center gap-1">
                Boost →
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
