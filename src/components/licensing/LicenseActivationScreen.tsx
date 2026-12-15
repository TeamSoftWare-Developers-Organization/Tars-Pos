import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface LicenseCheckStatus {
  is_valid: boolean;
  hardware_id: string;
  customer_name?: string | null;
  message: string;
}

interface LicenseActivationScreenProps {
  initialStatus?: LicenseCheckStatus | null;
  shopName?: string;
  onActivated: (status: LicenseCheckStatus) => void;
}

export const LicenseActivationScreen: React.FC<
  LicenseActivationScreenProps
> = ({
  initialStatus = null,
  shopName = "Tars POS — قطع الغيار والزيوت",
  onActivated,
}) => {
  const [status, setStatus] = useState<LicenseCheckStatus | null>(
    initialStatus
  );
  const [licenseInput, setLicenseInput] = useState<string>("");
  const [loadingCheck, setLoadingCheck] = useState<boolean>(!initialStatus);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const fetchCurrentStatus = async () => {
    try {
      setLoadingCheck(true);
      setErrorMsg("");
      const res = await invoke<LicenseCheckStatus>("check_app_license");
      setStatus(res);
      if (res.is_valid) {
        onActivated(res);
      }
    } catch (err: unknown) {
      setErrorMsg(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "تعذر قراءة حالة الترخيص من النظام."
      );
    } finally {
      setLoadingCheck(false);
    }
  };

  useEffect(() => {
    if (!initialStatus) {
      fetchCurrentStatus();
    }
  }, [initialStatus]);

  const handleCopyHardwareId = async () => {
    if (!status?.hardware_id) return;
    try {
      await navigator.clipboard.writeText(status.hardware_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg("تعذر النسخ التلقائي؛ يمكنك تحديد رمز الجهاز ونسخه يدوياً.");
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    const trimmed = licenseInput.trim();
    if (!trimmed) {
      setErrorMsg("يرجى لصق نص الترخيص الموقّع (JSON) قبل الضغط على تفعيل.");
      return;
    }

    try {
      setSubmitting(true);
      const activatedStatus = await invoke<LicenseCheckStatus>(
        "activate_app_license",
        { licenseJson: trimmed }
      );
      setStatus(activatedStatus);
      setLicenseInput("");
      onActivated(activatedStatus);
    } catch (err: unknown) {
      setErrorMsg(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "فشل تفعيل الترخيص. تأكد من مطابقة الرمز للجهاز."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      dir="rtl"
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#0f172a",
        padding: 20,
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 520,
          background: "#ffffff",
          color: "#111827",
          borderRadius: 14,
          padding: 28,
          boxShadow: "0 24px 50px rgba(0, 0, 0, 0.4)",
        }}
      >
        <div style={{ marginBottom: 18 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#1d4ed8" }}>
            {shopName} • حماية الترخيص المحلي
          </div>
          <h2 style={{ margin: "6px 0 6px", fontSize: 22, fontWeight: 800 }}>
            تفعيل النسخة على هذا الجهاز
          </h2>
          <p
            style={{
              margin: 0,
              fontSize: 13,
              color: "#4b5563",
              lineHeight: 1.6,
            }}
          >
            الترخيص مرتبط ببصمة عتاد الجهاز لمنع نسخ وتشغيل النظام على أجهزة
            أخرى دون إذن.
          </p>
        </div>

        {/* حالة الترخيص الحالية */}
        {loadingCheck ? (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "#f3f4f6",
              color: "#374151",
              fontSize: 13,
              marginBottom: 16,
            }}
          >
            جاري فحص حالة الترخيص وبصمة الجهاز...
          </div>
        ) : (
          status && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                background: status.is_valid ? "#dcfce7" : "#fef3c7",
                color: status.is_valid ? "#166534" : "#92400e",
                fontSize: 13,
                fontWeight: 600,
                marginBottom: 16,
                lineHeight: 1.5,
              }}
            >
              {status.message}
            </div>
          )
        )}

        {/* عرض رمز الجهاز (Hardware ID) */}
        <div
          style={{
            border: "1px solid #e5e7eb",
            borderRadius: 10,
            padding: 14,
            background: "#f8fafc",
            marginBottom: 18,
          }}
        >
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: "#475569",
              marginBottom: 8,
            }}
          >
            رمز الجهاز الحالي (Hardware ID) — أرسله للمزود لإصدار المفتاح:
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              background: "#ffffff",
              border: "1px solid #cbd5e1",
              borderRadius: 8,
              padding: "10px 12px",
            }}
          >
            <code
              style={{
                fontSize: 15,
                fontWeight: 800,
                color: "#0f172a",
                letterSpacing: 0.8,
                userSelect: "all",
              }}
            >
              {status?.hardware_id ?? "جاري التوليد..."}
            </code>

            <button
              type="button"
              onClick={handleCopyHardwareId}
              disabled={!status?.hardware_id}
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid #2563eb",
                background: copied ? "#15803d" : "#2563eb",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 12,
                cursor: status?.hardware_id ? "pointer" : "not-allowed",
                flexShrink: 0,
              }}
            >
              {copied ? "تم النسخ ✓" : "نسخ الرمز"}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: "#fee2e2",
              color: "#991b1b",
              fontSize: 13,
              fontWeight: 600,
              marginBottom: 14,
            }}
          >
            {errorMsg}
          </div>
        )}

        {/* نموذج إدخال كود / ملف الترخيص الموقّع */}
        <form onSubmit={handleActivate}>
          <label
            style={{
              display: "block",
              fontSize: 13,
              fontWeight: 700,
              marginBottom: 6,
            }}
          >
            الصق كود / محتوى ملف الترخيص (JSON):
          </label>
          <textarea
            rows={4}
            value={licenseInput}
            onChange={(e) => setLicenseInput(e.target.value)}
            disabled={submitting}
            placeholder='{"payload":{"hardware_id":"TARS-...","customer_name":"...","edition":"PRO-OFFLINE","expires_at_unix":null},"signature_b64":"..."}'
            style={{
              width: "100%",
              padding: 10,
              borderRadius: 8,
              border: "1px solid #9ca3af",
              fontSize: 12,
              fontFamily: "monospace",
              boxSizing: "border-box",
              direction: "ltr",
            }}
          />

          <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
            <button
              type="submit"
              disabled={submitting}
              style={{
                flex: 1,
                padding: "11px 16px",
                borderRadius: 8,
                border: "none",
                background: submitting ? "#6b7280" : "#15803d",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: 14,
                cursor: submitting ? "not-allowed" : "pointer",
              }}
            >
              {submitting
                ? "جاري التحقق والتفعيل..."
                : "تفعيل وتشغيل Tars POS"}
            </button>

            <button
              type="button"
              onClick={fetchCurrentStatus}
              disabled={submitting || loadingCheck}
              style={{
                padding: "11px 14px",
                borderRadius: 8,
                border: "1px solid #d1d5db",
                background: "#f9fafb",
                color: "#111827",
                fontWeight: 600,
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              إعادة فحص
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
