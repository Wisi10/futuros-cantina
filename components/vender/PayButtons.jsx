"use client";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { isManagerOrAbove } from "@/lib/utils";

// Tarjeta y Pago móvil cobran de un toque (son casi todas las ventas).
// El resto de los métodos queda en "Otro método o dividir".
export default function PayButtons({ disabled, processing, userRole, onQuickPay, onOpenPayment, left = null }) {
  const [more, setMore] = useState(false);
  const pay = (method) => { setMore(false); onQuickPay(method); };
  const open = (start) => { setMore(false); onOpenPayment(start); };
  const off = disabled || processing;
  const big = "flex-1 min-h-[60px] rounded-2xl text-base font-bold disabled:opacity-40 active:scale-[0.98] transition-all flex items-center justify-center";
  const small = "min-h-[48px] px-2 rounded-xl border border-stone-300 bg-white text-stone-800 text-sm font-semibold disabled:opacity-40 active:bg-stone-100";

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <button onClick={() => pay("datafono")} disabled={off} className={`${big} bg-brand text-white`}>
          {processing ? <Loader2 size={20} className="animate-spin" /> : "Tarjeta"}
        </button>
        <button onClick={() => pay("pago_movil")} disabled={off} className={`${big} bg-gold text-stone-900`}>
          {processing ? <Loader2 size={20} className="animate-spin" /> : "Pago móvil"}
        </button>
      </div>
      {more && (
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => pay("cash_bs")} disabled={off} className={small}>Efectivo Bs</button>
          <button onClick={() => pay("cash_usd")} disabled={off} className={small}>Efectivo $</button>
          <button onClick={() => open("zelle")} disabled={off} className={small}>Zelle</button>
          <button onClick={() => open("credit")} disabled={off} className={small}>Crédito</button>
          <button onClick={() => open("split")} disabled={off} className={small}>Dividir o dar vuelto</button>
          <button onClick={() => open(null)} disabled={off} className={small}>Factura u otra fecha</button>
          {isManagerOrAbove(userRole) && (
            <button onClick={() => open("cortesia")} disabled={off} className={`${small} col-span-2`}>Cortesía</button>
          )}
        </div>
      )}
      <div className="flex items-center justify-between">
        {left}
        <button onClick={() => setMore((v) => !v)} className={`min-h-[40px] text-sm font-semibold text-brand underline ${left ? "" : "mx-auto"}`}>
          {more ? "Ocultar" : "Otro método o dividir"}
        </button>
      </div>
    </div>
  );
}
