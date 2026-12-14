import React, { useCallback, useEffect, useState } from "react";
import type { PosBootstrapData } from "./tauri-types";
import { getPosBootstrapData } from "./services/tauriApi";
import { AppShell } from "./AppShell";

export function App() {
  const [data, setData] = useState<PosBootstrapData>({
    openShift: null,
    products: [],
    customers: [],
    defaultWarehouseId: 1,
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const res = await getPosBootstrapData();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <AppShell
      data={data}
      loading={loading}
      error={error}
      onRefreshData={loadData}
    />
  );
}

export default App;
