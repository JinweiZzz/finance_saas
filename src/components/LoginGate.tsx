import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface LoginGateProps {
  onEnterDemo: () => void;
  accessError?: string | null;
}

export function LoginGate({ onEnterDemo, accessError }: LoginGateProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(accessError || null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) {
      setError('当前未配置 Supabase 环境变量，请先进入本地演示模式或按 README 配置。');
      return;
    }
    setLoading(true);
    setError(null);
    const { error: signInErr } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (signInErr) {
      setError(signInErr.message === 'Invalid login credentials' ? '邮箱或密码不正确' : signInErr.message);
    }
    setLoading(false);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white/95 backdrop-blur shadow-2xl border border-slate-200/70 p-7">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-slate-900 text-sky-400 flex items-center justify-center shadow-sm">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Private Desk</h1>
            <p className="text-xs text-slate-500">仅限白名单成员登录访问</p>
          </div>
        </div>

        {(error || accessError) && (
          <div className="mb-4 rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
            {error || accessError}
          </div>
        )}

        {isSupabaseConfigured ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">登录邮箱</label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">密码</label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-medium py-2.5 text-sm transition cursor-pointer"
            >
              {loading ? '正在验证身份...' : '登录'}
            </button>

            <div className="pt-2 flex items-center gap-1.5 text-[11px] text-slate-400 justify-center">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>数据已由 Supabase RLS 白名单隔离保护</span>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl bg-amber-50 border border-amber-200/80 p-3.5 text-xs text-amber-800 leading-relaxed">
              当前环境尚未配置 <code className="font-mono">VITE_SUPABASE_URL</code>。你可以先进入本地演示模式体验全部功能（数据仅保存在你的浏览器本地）。
            </div>
            <button
              type="button"
              onClick={onEnterDemo}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-medium py-2.5 text-sm transition cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-sky-400" />
              <span>进入本地演示模式</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
