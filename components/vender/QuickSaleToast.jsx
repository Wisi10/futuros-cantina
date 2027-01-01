"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { formatREF, METHOD_LABELS } from "@/lib/utils";

const SECONDS = 10;

// Aviso de venta rápida cobrada, con 10 s para anularla de un toque.
// Después la venta sigue disponible en "Última venta" (recibo y anular).
export default function QuickSaleToast({ sale, undoing, onUndo, onExpire }) {
  const [left, setLeft] = useState(SECONDS);
  const expireRef = useRef(onExpire);
  expireRef.current = onExpire;

  useEffect(() => {
    if (undoing) return;
    if (left <= 0) { expireRef.current(); return; }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left, undoing]);

  return (
    <div role="status" className="fixed top-3 left-3 right-3 sm:left-4 sm:right-auto sm:w-[420px] z-40 bg-ok text-white rounded-2xl shadow-xl p-2.5 pl-4 flex items-center gap-3">
      <CheckCircle2 size={22} className="shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="font-bold">Venta cobrada</p>
        <p className="text-sm">{formatREF(sale.total)} · {METHOD_LABELS[sale.method] || sale.method}</p>
      </div>
      <button onClick={onUndo} disabled={undoing}
        className="min-h-[48px] px-4 rounded-xl bg-white text-stone-900 text-sm font-bold disabled:opacity-60">
        {undoing ? <Loader2 size={18} className="animate-spin" /> : `Anular (${left})`}
      </button>
    </div>
  );
}
