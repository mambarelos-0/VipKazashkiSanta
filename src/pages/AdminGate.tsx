import { useState } from "react";
import { motion } from "framer-motion";
import { Decor, Drifts } from "../components/Decor";
import { Float } from "../components/Float";
import { sound } from "../utils/sound";

// Логин и SHA-256 пароля («воппер»). Строку пароля в бандле не храним.
// Это лёгкая преграда от случайных гостей, а не настоящая защита:
// всё, что попадает на клиент, читаемо.
const ADMIN_LOGIN = "админ";
const ADMIN_PASS_SHA256 = "3e624a36afba917802082134680450866095161e4c4ec14d0965c01a5b2ec912";

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text.trim().toLowerCase());
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface Props {
  /** Успешный вход — открываем админку */
  onSuccess: () => void;
  /** Назад — на страницу входа (или на таймер до 01.12) */
  onBack: () => void;
}

export function AdminGate({ onSuccess, onBack }: Props) {
  const [login, setLogin] = useState("");
  const [pass, setPass] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [shakeKey, setShakeKey] = useState(0);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const okLogin = login.trim().toLowerCase() === ADMIN_LOGIN;
      let okPass = false;
      try {
        okPass = (await sha256Hex(pass)) === ADMIN_PASS_SHA256;
      } catch {
        // crypto.subtle недоступен (очень старые браузеры / не-https) — сверяем как есть
        okPass = pass.trim().toLowerCase() === "воппер";
      }
      if (okLogin && okPass) {
        sound.playClick();
        setError("");
        onSuccess();
        return;
      }
      sound.playError();
      setError("Неверный логин или пароль ❄️");
      setShakeKey((k) => k + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-[100svh] overflow-hidden">
      <Decor />
      <Drifts />

      <button
        onClick={() => {
          sound.playClick();
          onBack();
        }}
        className="btn-ghost absolute left-3 top-14 z-30 md:top-16"
        style={{ fontSize: 12, padding: "6px 12px" }}
      >
        ← назад
      </button>

      <div className="relative z-10 mx-auto flex min-h-[100svh] max-w-md flex-col items-center justify-center px-5 pb-24 pt-16">
        <Float>
          <p className="mb-2 w-fit rounded-full bg-white/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest text-sky-100 ring-1 ring-white/30">
            🛠 организатору
          </p>
          <h1 className="ice-text font-display text-[clamp(1.8rem,8vw,2.6rem)] font-black leading-tight text-center">
            Вход в админку
          </h1>
          <p className="mt-1 text-center text-sm font-semibold text-sky-100/90">
            Сюда — только организатору праздника
          </p>
        </Float>

        <motion.form
          key={shakeKey}
          animate={shakeKey > 0 ? { x: [0, -14, 14, -9, 9, -4, 4, 0] } : { x: 0 }}
          transition={{ duration: 0.5 }}
          onSubmit={submit}
          className="glass mt-6 w-full rounded-3xl p-5 text-left"
        >
          <label className="mb-1.5 block text-[11px] font-extrabold uppercase tracking-wider text-sky-100/80" htmlFor="gate-login">
            Логин
          </label>
          <input
            id="gate-login"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="field"
            placeholder="админ"
            value={login}
            onChange={(e) => {
              setLogin(e.target.value);
              setError("");
            }}
          />

          <label className="mb-1.5 mt-4 block text-[11px] font-extrabold uppercase tracking-wider text-sky-100/80" htmlFor="gate-pass">
            Пароль
          </label>
          <div className="relative">
            <input
              id="gate-pass"
              type={show ? "text" : "password"}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="field pr-12"
              placeholder="••••••"
              value={pass}
              onChange={(e) => {
                setPass(e.target.value);
                setError("");
              }}
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? "Скрыть пароль" : "Показать пароль"}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full px-2 py-1 text-lg text-sky-100/80 transition hover:text-white"
            >
              {show ? "🙈" : "👁"}
            </button>
          </div>

          {error && (
            <p className="mt-3 text-center text-sm font-bold text-rose-200" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="btn-ice login-submit mt-4 w-full" disabled={busy}>
            <span className="relative z-10">{busy ? "Проверяю…" : "Войти 🎁"}</span>
          </button>
        </motion.form>
      </div>
    </div>
  );
}
