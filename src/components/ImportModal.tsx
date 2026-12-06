import { useState, type ChangeEvent } from 'react';
import { Camera, Check, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import {
  parseHoldingsCsv,
  recognizeHoldingsFromScreenshot,
  type ParsedHoldingCandidate,
} from '../lib/parsers';
import type { AppSettings, LocalPreferences, OwnerKey, PlatformKey } from '../types';
import { MARKET_META, PLATFORM_META, PLATFORM_ORDER, UNDERLYING_META } from '../types';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  prefs: LocalPreferences;
  onImportConfirm: (items: ParsedHoldingCandidate[]) => Promise<void>;
}

export function ImportModal({ open, onClose, settings, prefs, onImportConfirm }: ImportModalProps) {
  const [mode, setMode] = useState<'screenshot' | 'csv'>('screenshot');
  const [platform, setPlatform] = useState<PlatformKey>('chuancai');
  const [owner, setOwner] = useState<OwnerKey>('me');
  const [csvText, setCsvText] = useState('');
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ParsedHoldingCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      setPreviewImg(dataUrl);
      if (!prefs.aiApiKey || !prefs.aiModel || !prefs.aiBaseUrl) {
        setError('请先到「设置」页填入你自己的视觉大模型 API（仅保存在本地浏览器，不上传服务器）。');
        return;
      }
      setLoading(true);
      try {
        const parsed = await recognizeHoldingsFromScreenshot({
          imageDataUrl: dataUrl,
          aiBaseUrl: prefs.aiBaseUrl,
          aiApiKey: prefs.aiApiKey,
          aiModel: prefs.aiModel,
          platform,
          owner,
        });
        setCandidates(parsed);
        if (parsed.length === 0) setError('未能从截图中识别到持仓条目，可以换一张更清晰的截图重试。');
      } catch (err) {
        setError(err instanceof Error ? err.message : '识别失败');
      } finally {
        setLoading(false);
      }
    };
    reader.readAsDataURL(file);
  }

  function handleCsvFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      setCsvText(text);
      const parsed = parseHoldingsCsv(text, platform, owner);
      setCandidates(parsed);
      setError(parsed.length === 0 ? '未解析到有效持仓行，请检查格式。' : null);
    };
    reader.readAsText(file);
  }

  function handleParseCsvText() {
    setError(null);
    const parsed = parseHoldingsCsv(csvText, platform, owner);
    setCandidates(parsed);
    if (parsed.length === 0) {
      setError('未解析到有效持仓行。支持 Charles Schwab 导出 CSV，或每行：代码,名称,份额,成本价');
    }
  }

  async function handleConfirm() {
    const chosen = candidates.filter((c) => c.selected);
    if (chosen.length === 0) return;
    setImporting(true);
    try {
      await onImportConfirm(chosen);
      setCandidates([]);
      setPreviewImg(null);
      setCsvText('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">快捷同步 / 批量导入持仓</h3>
            <p className="text-xs text-slate-500">支持川财/国泰海通/支付宝/景顺/京东黄金/汇丰香港截图 AI 识别，或 Schwab CSV 导入</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setMode('screenshot')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer ${mode === 'screenshot' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'}`}
              >
                <Camera className="w-3.5 h-3.5" />
                持仓截图 AI 识别
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('csv');
                  setPlatform('schwab');
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer ${mode === 'csv' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'}`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Schwab CSV / 文本导入
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as PlatformKey)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 bg-white"
              >
                {PLATFORM_ORDER.map((k) => (
                  <option key={k} value={k}>{PLATFORM_META[k].label}</option>
                ))}
              </select>
              <select
                value={owner}
                onChange={(e) => setOwner(e.target.value as OwnerKey)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 bg-white"
              >
                <option value="me">{settings.me_label}</option>
                <option value="partner">{settings.partner_label}</option>
                <option value="joint">{settings.joint_label}</option>
              </select>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          {mode === 'screenshot' ? (
            <div className="rounded-xl border-2 border-dashed border-slate-200 p-5 text-center space-y-3 bg-slate-50/50">
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium cursor-pointer hover:bg-slate-800">
                <Upload className="w-4 h-4" />
                <span>选择券商 / 支付宝 / 景顺 / 京东黄金 / 汇丰香港持仓截图</span>
                <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
              </label>
              <p className="text-[11px] text-slate-500">
                图片直接从你的浏览器发往你在「设置」中填写的模型接口，不会经过第三方中转服务器。
              </p>
              {loading && (
                <div className="flex items-center justify-center gap-2 text-xs text-sky-600 pt-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>正在识别截图中的持仓标的与份额...</span>
                </div>
              )}
              {previewImg && (
                <img src={previewImg} alt="preview" className="max-h-40 mx-auto rounded-lg border border-slate-200" />
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-600">
                  在 Charles Schwab 网页点击 Positions → Export CSV 上传，或粘贴每行 <code className="bg-slate-100 px-1 rounded">代码,名称,份额,成本价</code>
                </span>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>上传 CSV</span>
                  <input type="file" accept=".csv,.txt" onChange={handleCsvFile} className="hidden" />
                </label>
              </div>
              <textarea
                rows={5}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={'示例：\nQQQ, Invesco QQQ, 20, 450\n006479, 广发纳斯达克100C, 5000, 6.45'}
                className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
              <button
                type="button"
                onClick={handleParseCsvText}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
              >
                解析预览
              </button>
            </div>
          )}

          {candidates.length > 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 flex items-center justify-between">
                <span>核对解析结果（同名同平台持仓将自动更新份额与成本）</span>
                <span>已选 {candidates.filter((c) => c.selected).length} / {candidates.length} 条</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/70 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="p-2 text-center">选</th>
                      <th className="p-2 text-left">代码</th>
                      <th className="p-2 text-left">名称</th>
                      <th className="p-2 text-left">市场/底层</th>
                      <th className="p-2 text-right">份额</th>
                      <th className="p-2 text-right">成本价</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {candidates.map((c, idx) => (
                      <tr key={`${c.symbol}-${idx}`} className="hover:bg-slate-50">
                        <td className="p-2 text-center">
                          <input
                            type="checkbox"
                            checked={c.selected}
                            onChange={(e) => {
                              const next = [...candidates];
                              next[idx] = { ...next[idx], selected: e.target.checked };
                              setCandidates(next);
                            }}
                          />
                        </td>
                        <td className="p-2 font-mono font-medium">
                          <input
                            value={c.symbol}
                            onChange={(e) => {
                              const next = [...candidates];
                              next[idx] = { ...next[idx], symbol: e.target.value.toUpperCase() };
                              setCandidates(next);
                            }}
                            className="w-24 border border-slate-200 rounded px-1.5 py-0.5"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            value={c.name}
                            onChange={(e) => {
                              const next = [...candidates];
                              next[idx] = { ...next[idx], name: e.target.value };
                              setCandidates(next);
                            }}
                            className="w-36 border border-slate-200 rounded px-1.5 py-0.5"
                          />
                        </td>
                        <td className="p-2 text-slate-500">
                          {MARKET_META[c.market].label} / {UNDERLYING_META[c.underlying_class].label}
                        </td>
                        <td className="p-2 text-right">
                          <input
                            type="number"
                            step="any"
                            value={c.shares}
                            onChange={(e) => {
                              const next = [...candidates];
                              next[idx] = { ...next[idx], shares: Number(e.target.value) };
                              setCandidates(next);
                            }}
                            className="w-20 text-right border border-slate-200 rounded px-1.5 py-0.5"
                          />
                        </td>
                        <td className="p-2 text-right">
                          <input
                            type="number"
                            step="any"
                            value={c.avg_cost}
                            onChange={(e) => {
                              const next = [...candidates];
                              next[idx] = { ...next[idx], avg_cost: Number(e.target.value) };
                              setCandidates(next);
                            }}
                            className="w-20 text-right border border-slate-200 rounded px-1.5 py-0.5"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={importing || candidates.filter((c) => c.selected).length === 0}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{importing ? '写入中...' : '确认导入'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
