import { BookOpen, Newspaper } from 'lucide-react';

const choices = [
  { key: 'tracking', label: '监督信号', icon: Newspaper },
  { key: 'journal', label: '投资复盘', icon: BookOpen },
] as const;

type InformationTab = typeof choices[number]['key'];

export function isInformationTab(key: string): key is InformationTab {
  return key === 'tracking' || key === 'journal';
}

export function InformationNav({ current, onSelect }: {
  current: InformationTab;
  onSelect: (key: InformationTab) => void;
}) {
  return (
    <nav aria-label="信息整理" className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
      <h2 className="text-lg font-semibold tracking-tight text-slate-900">信息整理</h2>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1">
        {choices.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            aria-pressed={current === key}
            onClick={() => onSelect(key)}
            className={`inline-flex items-center justify-center gap-2 rounded-lg px-5 py-2 text-sm font-medium transition cursor-pointer focus-visible:outline-2 focus-visible:outline-sky-600 ${
              current === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Icon aria-hidden="true" className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>
    </nav>
  );
}
