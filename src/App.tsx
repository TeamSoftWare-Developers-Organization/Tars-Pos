import React, { useCallback, useEffect, useState } from "react";
import type { PosBootstrapData } from "./tauri-types";
import { getPosBootstrapData } from "./services/tauriApi";
import { AppShell } from "./AppShell";

const EMPTY_BOOTSTRAP: PosBootstrapData = {
  openShift: null,
  products: [],
  customers: [],
  defaultWarehouseId: 1,
};

/**
 * ملف الجذر (src/App.tsx) لمشروع Tars POS:
 * يحمّل البيانات الأولية بأمان (حتى في التشغيل الأول قبل seed.ts)
 * ويوفر دالة التحديث التلقائي bootstrapData بعد الفواتير وإغلاق اليومية واستعادة النسخ الاحتياطية.
 */
export function App() {
  const [data, setData] = useState<PosBootstrapData>(EMPTY_BOOTSTRAP);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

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
    bootstrapData();
  }, [bootstrapData]);

  return (
    <AppShell
      data={data}
      loading={loading}
      error={error}
      onRefreshData={bootstrapData}
    />
  );
}

export default App;
