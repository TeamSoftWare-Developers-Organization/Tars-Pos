import React, { useState } from "react";
import { Lock, LogIn, ShieldCheck } from "lucide-react";
import {
  DEFAULT_ROLE_PERMISSIONS,
  type AuthenticatedSession,
} from "../../services/auth.service";

interface LoginScreenProps {
  onAuthenticate: (
    username: string,
    password: string
  ) => Promise<AuthenticatedSession>;
  onLoginSuccess: (session: AuthenticatedSession) => void;
}

export function LoginScreen({
  onAuthenticate,
  onLoginSuccess,
}: LoginScreenProps) {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const pwd = password;
    setPassword(""); // مسح كلمة المرور من الذاكرة فوراً
    try {
      const session = await onAuthenticate(username, pwd);
      onLoginSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-slate-100 p-4 dark:bg-slate-950"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 bg-white p-8 shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-600 text-2xl font-black text-white shadow">
            ت
          </div>
          <h1 className="mt-3 text-xl font-extrabold text-slate-900 dark:text-white">
            تسجيل الدخول — Tars POS
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            التحقق الآمن عبر نواة Rust (Argon2id)
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs font-bold text-rose-800">
            {error}
          </div>
        )}

        <div className="space-y-3">
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
            <span>اسم المستخدم</span>
            <input
              required
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </label>

          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
            <span>كلمة المرور</span>
            <input
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 py-3 text-sm font-extrabold text-white shadow hover:bg-amber-700 disabled:opacity-60"
        >
          <LogIn className="h-4 w-4" />
          <span>{loading ? "جاري التحقق..." : "دخول إلى النظام"}</span>
        </button>
      </form>
    </div>
  );
}

interface SessionLockOverlayProps {
  session: AuthenticatedSession;
  onUnlock: (username: string, password: string) => Promise<AuthenticatedSession>;
  onUnlocked: () => void;
  onLogout: () => void;
}

/**
 * شاشة قفل الجلسة السريع (SessionLockOverlay):
 * تُبقي اسم المستخدم الحالي معروفاً وتطلب إعادة التحقق الفعلي بكلمة المرور مع مسحها فوراً من الذاكرة.
 */
export function SessionLockOverlay({
  session,
  onUnlock,
  onUnlocked,
  onLogout,
}: SessionLockOverlayProps) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const pwd = password;
    setPassword(""); // مسح كلمة المرور فوراً من الذاكرة
    try {
      await onUnlock(session.username, pwd);
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
    >
      <form
        onSubmit={handleUnlock}
        className="w-full max-w-sm space-y-4 rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl"
      >
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-600/20 text-amber-400">
            <Lock className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-lg font-extrabold">الجلسة مقفلة</h2>
          <p className="mt-1 text-xs text-slate-400">
            المستخدم الحالي: <span className="font-bold text-white">{session.fullName}</span> ({session.username})
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 p-2.5 text-xs font-bold text-rose-200">
            {error}
          </div>
        )}

        <input
          type="password"
          required
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="أدخل كلمة المرور لفتح القفل"
          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
        />

        <button
          type="submit"
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 py-2.5 text-sm font-extrabold text-white hover:bg-amber-700 disabled:opacity-60"
        >
          <ShieldCheck className="h-4 w-4" />
          <span>{busy ? "جاري التحقق..." : "فتح قفل الجلسة"}</span>
        </button>

        <button
          type="button"
          onClick={onLogout}
          className="w-full text-center text-xs font-semibold text-slate-400 hover:text-white"
        >
          تسجيل الخروج والتبديل لمستخدم آخر
        </button>
      </form>
    </div>
  );
}

/** جلسة مدير افتراضية مساعدة لوضع التطوير السريع */
export const DEV_ADMIN_SESSION: AuthenticatedSession = {
  userId: 1,
  username: "admin",
  fullName: "مدير النظام",
  role: "admin",
  permissions: DEFAULT_ROLE_PERMISSIONS.admin,
};
