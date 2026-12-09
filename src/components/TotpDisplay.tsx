import { useEffect, useState, useCallback, useRef } from "react";
import { RefreshCw, AlertTriangle, Hash } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatOtpCodeGroups, formatOtpCodeText, getStoredTimeOffsetSecs } from "../lib/otp";
import type { OtpAlgorithm, OtpType, TotpCodeResponse } from "../types";

interface TotpDisplayProps {
  itemId: string;
  getTotpCode: (id: string, timeOffsetSecs?: number) => Promise<TotpCodeResponse>;
  onIncrementHotp?: (id: string) => Promise<TotpCodeResponse>;
  onSetHotpCounter?: (id: string, counter: number) => Promise<TotpCodeResponse>;
  onCodeChange?: (code: string | null) => void;
  onCopyCode?: (code: string) => void;
}

export function TotpDisplay({
  itemId,
  getTotpCode,
  onIncrementHotp,
  onSetHotpCounter,
  onCodeChange,
  onCopyCode,
}: TotpDisplayProps) {
  const { t } = useTranslation();
  const [code, setCode] = useState<string | null>(null);
  const [nextCode, setNextCode] = useState<string | null>(null);
  const [otpType, setOtpType] = useState<OtpType>("totp");
  const [algorithm, setAlgorithm] = useState<OtpAlgorithm>("SHA1");
  const [digits, setDigits] = useState<number>(6);
  const [counter, setCounter] = useState<number>(0);
  const [period, setPeriod] = useState<number>(30);
  const [validUntil, setValidUntil] = useState<number | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(30000);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCounterEdit, setShowCounterEdit] = useState(false);
  const [counterInput, setCounterInput] = useState("0");

  const fetchingRef = useRef(false);

  const applyResponse = useCallback(
    (result: TotpCodeResponse, animate: boolean) => {
      if (result.success && result.code) {
        setError(null);
        const type = result.otpType ?? "totp";
        setOtpType(type);
        setAlgorithm(result.algorithm ?? "SHA1");
        setDigits(result.digits ?? result.code.length);
        setNextCode(result.nextCode ?? null);

        if (typeof result.counter === "number") {
          setCounter(result.counter);
          setCounterInput(String(result.counter));
        }

        const stepSecs = result.step && result.step > 0 ? result.step : 30;
        setPeriod(stepSecs);

        if (result.validUntil) {
          setValidUntil(result.validUntil);
          setRemainingMs(Math.max(0, result.validUntil - Date.now()));
        } else {
          setValidUntil(null);
        }

        if (animate) {
          setIsTransitioning(true);
          setTimeout(() => {
            setCode(result.code);
            onCodeChange?.(result.code);
            setIsTransitioning(false);
          }, 120);
        } else {
          setCode(result.code);
          onCodeChange?.(result.code);
        }
      } else {
        setCode(null);
        setNextCode(null);
        setValidUntil(null);
        onCodeChange?.(null);
        setError(result.error || "Failed to generate OTP code");
      }
    },
    [onCodeChange]
  );

  const fetchCode = useCallback(
    async (animate = true) => {
      if (fetchingRef.current) return;
      fetchingRef.current = true;
      try {
        const offset = getStoredTimeOffsetSecs();
        const result = await getTotpCode(itemId, offset);
        applyResponse(result, animate);
      } catch (e: any) {
        setError(e?.toString() || "Failed to fetch OTP code");
        onCodeChange?.(null);
      } finally {
        fetchingRef.current = false;
      }
    },
    [itemId, getTotpCode, applyResponse, onCodeChange]
  );

  // Initial load on item change
  useEffect(() => {
    setError(null);
    setCode(null);
    setShowCounterEdit(false);
    fetchCode(false);
  }, [fetchCode]);

  // Accurate wall-clock countdown for TOTP / Steam (resilient to sleep / tab throttling)
  useEffect(() => {
    if (otpType === "hotp" || !validUntil) return;

    const tick = () => {
      const rem = validUntil - Date.now();
      if (rem <= 0) {
        setRemainingMs(0);
        fetchCode(true);
      } else {
        setRemainingMs(rem);
      }
    };

    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [otpType, validUntil, fetchCode]);

  const handleNextHotp = async () => {
    if (!onIncrementHotp || isAdvancing) return;
    setIsAdvancing(true);
    try {
      const result = await onIncrementHotp(itemId);
      applyResponse(result, true);
    } catch (e: any) {
      setError(e?.toString() || "Failed to increment HOTP counter");
    } finally {
      setIsAdvancing(false);
    }
  };

  const handleApplyCounter = async () => {
    if (!onSetHotpCounter || isAdvancing) return;
    const parsed = parseInt(counterInput, 10);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setIsAdvancing(true);
    try {
      const result = await onSetHotpCounter(itemId, parsed);
      applyResponse(result, true);
      setShowCounterEdit(false);
    } catch (e: any) {
      setError(e?.toString() || "Failed to set HOTP counter");
    } finally {
      setIsAdvancing(false);
    }
  };

  if (error) {
    return (
      <div className="flex flex-col items-center gap-2 py-5 px-3 text-center">
        <AlertTriangle className="w-6 h-6 text-danger-text/80" strokeWidth={1.5} />
        <p className="text-xs font-medium text-danger-text">{t("detailDrawer.otpError", "OTP Error")}</p>
        <p className="text-[11px] text-muted-dark break-words max-w-[260px]">{error}</p>
      </div>
    );
  }

  const remainingSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const progress = Math.max(0, Math.min(1, remainingMs / (period * 1000)));
  const circumference = 2 * Math.PI * 34; // r=34
  const dashoffset = circumference * (1 - progress);
  const urgentThreshold = Math.min(5, Math.max(2, Math.floor(period / 6)));
  const isUrgent = remainingSeconds <= urgentThreshold;
  const groups = code ? formatOtpCodeGroups(code, otpType) : [];
  const timeOffset = getStoredTimeOffsetSecs();

  const badges: string[] = [];
  if (otpType === "steam") {
    badges.push("STEAM");
  } else if (otpType === "hotp") {
    badges.push(`HOTP #${counter}`);
  }
  if (otpType !== "steam" && algorithm !== "SHA1") {
    badges.push(algorithm);
  }
  if (otpType === "totp" && period !== 30) {
    badges.push(`${period}s`);
  }
  if (otpType !== "steam" && digits !== 6) {
    badges.push(`${digits}d`);
  }
  if (otpType !== "hotp" && timeOffset !== 0) {
    badges.push(`${timeOffset > 0 ? "+" : ""}${timeOffset}s`);
  }

  return (
    <div className="flex flex-col items-center gap-4 py-3">
      {/* Parameter Badges (only shown for non-default or special OTP types) */}
      {badges.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {badges.map((badge) => (
            <span
              key={badge}
              className="px-2 py-0.5 rounded-md text-[10px] font-mono font-medium
                         bg-surface-sunken border border-border-subtle text-muted"
            >
              {badge}
            </span>
          ))}
        </div>
      )}

      {/* TOTP / Steam Circular Countdown OR HOTP Counter Controls */}
      {otpType !== "hotp" ? (
        <div className="relative w-[76px] h-[76px]">
          <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
            <circle
              cx="50"
              cy="50"
              r="34"
              fill="none"
              stroke="var(--ring-track)"
              strokeWidth="5"
            />
            <circle
              cx="50"
              cy="50"
              r="34"
              fill="none"
              stroke={isUrgent ? "var(--ring-urgent)" : "var(--ring-active)"}
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashoffset}
              className="transition-[stroke-dashoffset] duration-200 ease-linear"
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <span
              className={`text-[15px] font-medium tracking-tight ${
                isUrgent ? "text-danger-text" : "text-primary/90"
              }`}
            >
              {remainingSeconds}s
            </span>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleNextHotp}
              disabled={isAdvancing}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium
                         bg-surface-sunken hover:bg-black/10 dark:hover:bg-white/[0.12] border border-border
                         text-primary transition-all duration-200 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isAdvancing ? "animate-spin" : ""}`} strokeWidth={1.8} />
              {t("detailDrawer.hotpNext", "Generate Next")}
            </button>
            <button
              type="button"
              onClick={() => setShowCounterEdit(!showCounterEdit)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs text-muted
                         bg-surface-sunken hover:bg-black/5 dark:hover:bg-white/[0.08] border border-border-subtle
                         transition-colors cursor-pointer"
              title={t("detailDrawer.hotpCounter", "Counter")}
            >
              <Hash className="w-3 h-3" />
              {counter}
            </button>
          </div>
          {showCounterEdit && (
            <div className="flex items-center gap-1.5 mt-1">
              <input
                type="number"
                min={0}
                value={counterInput}
                onChange={(e) => setCounterInput(e.target.value)}
                className="w-24 px-2.5 py-1 text-xs font-mono rounded-lg bg-surface-sunken border border-border-subtle text-primary outline-none"
              />
              <button
                type="button"
                onClick={handleApplyCounter}
                disabled={isAdvancing}
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-primary/90 text-background hover:bg-primary cursor-pointer"
              >
                {t("detailDrawer.hotpSync", "Set")}
              </button>
            </div>
          )}
        </div>
      )}

      {/* OTP Code Display (adapts font size to digit length so 8-10 digits never wrap) */}
      <div
        className={`flex gap-2.5 font-mono font-semibold tracking-widest text-primary
                    transition-opacity duration-150 ${isTransitioning ? "opacity-0" : "opacity-100"} ${
          code && code.length >= 9
            ? "text-[24px]"
            : code && code.length >= 8
            ? "text-[28px]"
            : "text-[32px]"
        }`}
      >
        {code ? (
          groups.map((grp, idx) => <span key={idx}>{grp}</span>)
        ) : (
          <span>--- ---</span>
        )}
      </div>

      {/* Next Code Preview during final seconds */}
      {otpType !== "hotp" && isUrgent && nextCode && (
        <button
          type="button"
          onClick={() => onCopyCode?.(nextCode)}
          className="flex items-center gap-2 px-3 py-1 rounded-lg text-[11px] text-muted
                     bg-surface-sunken hover:bg-black/5 dark:hover:bg-white/[0.08] border border-border-subtle
                     transition-colors cursor-pointer"
          title="Click to copy next code"
        >
          <span className="text-muted-dark">{t("detailDrawer.nextCode", "Next")}:</span>
          <span className="font-mono font-medium text-primary/80 tracking-wider">
            {formatOtpCodeText(nextCode, otpType)}
          </span>
        </button>
      )}
    </div>
  );
}
