"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { countQueue } from "@/lib/offlineQueue";

// Hook que detecta el estado real de conexión a Supabase y cuenta ventas en cola.
// Pinga cada PING_INTERVAL_MS. 3 fallos seguidos → offline. 1 éxito → online.
//
// El ping usa la sesión del usuario (anon no tiene permisos desde la migración 053).
// Cualquier respuesta < 500 cuenta como online: un 401 prueba que SÍ hay internet.
//
// Retorna: { isOnline, isChecking, pendingCount, failedCount, refreshPending, forceCheck }
const PING_INTERVAL_MS = 15 * 1000; // 15s entre pings (no abusar)
const PING_TIMEOUT_MS = 5 * 1000;   // 5s timeout por ping
const FAILS_TO_GO_OFFLINE = 3;

// Token de la sesión, sin dejar que un refresh lento bloquee el ping.
async function sessionToken(fallback) {
  try {
    return await Promise.race([
      supabase.auth.getSession().then(({ data }) => data?.session?.access_token || fallback),
      new Promise((resolve) => setTimeout(() => resolve(fallback), 1500)),
    ]);
  } catch (_) { return fallback; }
}

export function useConnectionStatus() {
  const [isOnline, setIsOnline] = useState(true);
  const [isChecking, setIsChecking] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const failCountRef = useRef(0);
  const intervalRef = useRef(null);

  const refreshPending = useCallback(async () => {
    try {
      const { pending, failed } = await countQueue();
      setPendingCount(pending);
      setFailedCount(failed);
    } catch (_) { /* IndexedDB no disponible, ignorar */ }
  }, []);

  const pingSupabase = useCallback(async () => {
    if (typeof window === "undefined") return true;
    if (!navigator.onLine) {
      failCountRef.current = FAILS_TO_GO_OFFLINE;
      setIsOnline(false);
      return false;
    }
    setIsChecking(true);
    let timeoutId;
    try {
      // Ping liviano: head request a Supabase REST con limit 0
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL || supabase?.supabaseUrl;
      const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || supabase?.supabaseKey;
      if (!url || !key) throw new Error("Sin credenciales Supabase");
      const token = await sessionToken(key);
      const controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
      const res = await fetch(url + "/rest/v1/products?select=id&limit=1", {
        signal: controller.signal,
        headers: { apikey: key, Authorization: "Bearer " + token },
      });
      if (res.status < 500) {
        failCountRef.current = 0;
        setIsOnline(true);
        return true;
      }
      throw new Error("HTTP " + res.status);
    } catch (_) {
      failCountRef.current += 1;
      if (failCountRef.current >= FAILS_TO_GO_OFFLINE) {
        setIsOnline(false);
      }
      return false;
    } finally {
      clearTimeout(timeoutId);
      setIsChecking(false);
    }
  }, []);

  // Init + interval
  useEffect(() => {
    pingSupabase();
    refreshPending();
    intervalRef.current = setInterval(() => {
      pingSupabase();
      refreshPending();
    }, PING_INTERVAL_MS);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [pingSupabase, refreshPending]);

  // Browser online/offline events
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => { failCountRef.current = 0; pingSupabase(); };
    const handleOffline = () => { failCountRef.current = FAILS_TO_GO_OFFLINE; setIsOnline(false); };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [pingSupabase]);

  return {
    isOnline,
    isChecking,
    pendingCount,
    failedCount,
    refreshPending,
    forceCheck: pingSupabase,
  };
}
