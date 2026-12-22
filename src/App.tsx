import React, { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { PosBootstrapData } from "./tauri-types";
import { getPosBootstrapData } from "./services/tauriApi";
import type { AuthenticatedSession } from "./services/auth.service";
import {
  LoginScreen,
  SessionLockOverlay,
} from "./components/auth/AuthSessionGate";
import {
  LicenseActivationScreen,
  type LicenseCheckStatus,
} from "./components/licensing/LicenseActivationScreen";
import { AppShell } from "./AppShell";

const EMPTY_BOOTSTRAP: PosBootstrapData = {
  openShift: null,
  products: [],
  customers: [],
  defaultWarehouseId: 1,
};

const INACTIVITY_LOCK_MS = 10 * 60 * 1000; // قفل تلقائي بعد 10 دقائق من الخمول

export function App() {
  const [licenseOk, setLicenseOk] = useState<boolean>(false);
  const [licenseStatus, setLicenseStatus] = useState<LicenseCheckStatus | null>(
    null
  );
  const [session, setSession] = useState<AuthenticatedSession | null>(null);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [data, setData] = useState<PosBootstrapData>(EMPTY_BOOTSTRAP);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<LicenseCheckStatus>("check_app_license")
      .then((res) => {
        setLicenseStatus(res);
        setLicenseOk(res.is_valid);
      })
      .catch(() => {
        setLicenseOk(false);
      });
  }, []);

  const bootstrapData = useCallback(async () => {
    try {
      setError(null);
      const res = await getPosBootstrapData();
      setData({
        openShift: res?.openShift ?? null,
        products: Array.isArray(res?.products) ? res.products : [],
        customers: Array.isArray(res?.customers) ? res.customers : [],
        defaultWarehouseId: res?.defaultWarehouseId ?? 1,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setData(EMPTY_BOOTSTRAP);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session) {
      bootstrapData();
    }
  }, [session, bootstrapData]);

  // مؤقت القفل التلقائي عند الخمول (10 دقائق على keydown و pointerdown)
  useEffect(() => {
    if (!session || isLocked) return;
    let timer = setTimeout(() => setIsLocked(true), INACTIVITY_LOCK_MS);
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setIsLocked(true), INACTIVITY_LOCK_MS);
    };
    window.addEventListener("keydown", resetTimer);
    window.addEventListener("pointerdown", resetTimer);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", resetTimer);
      window.removeEventListener("pointerdown", resetTimer);
    };
  }, [session, isLocked]);

  const handleAuthenticate = async (
    username: string,
    password: string
  ): Promise<AuthenticatedSession> => {
    const cleanUsername = username.trim();
    if (!cleanUsername || !password.trim()) {
      throw new Error("يرجى إدخال اسم المستخدم وكلمة المرور.");
    }
    return invoke<AuthenticatedSession>("authenticate_user", {
      username: cleanUsername,
      password,
    });
  };

  if (!licenseOk) {
    return (
      <LicenseActivationScreen
        initialStatus={licenseStatus}
        onActivated={(activated) => {
          setLicenseStatus(activated);
          setLicenseOk(activated.is_valid);
        }}
      />
    );
  }

  if (!session) {
    return (
      <LoginScreen
        onAuthenticate={handleAuthenticate}
        onLoginSuccess={(s) => {
          setSession(s);
          setIsLocked(false);
        }}
      />
    );
  }

  return (
    <>
      <AppShell
        session={session}
        onLockSession={() => setIsLocked(true)}
        onLogout={() => {
          setIsLocked(false);
          setSession(null);
        }}
        data={data}
        loading={loading}
        error={error}
        onRefreshData={bootstrapData}
      />

      {isLocked && (
        <SessionLockOverlay
          session={session}
          onUnlock={handleAuthenticate}
          onUnlocked={() => setIsLocked(false)}
          onLogout={() => {
            setIsLocked(false);
            setSession(null);
          }}
        />
      )}
    </>
  );
}

export default App;
