"use client";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { ArrowLeft, Loader2, Search, AlertCircle, User, Plus, Trash2, CheckCircle, Split, FileText, Receipt, Calendar } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { formatBs, formatREFsec, PAYMENT_METHODS, METHOD_LABELS, ProductImage } from "@/lib/utils";
import ClientLink from "@/components/shared/ClientLink";

// Mixed-mode methods (everything except credit). Cortesia is exclusive.
const MIXED_METHODS = PAYMENT_METHODS.filter((m) => !m.exclusive);

function round2(n) { return Math.round(Number(n) * 100) / 100; }

// Helpers para "venta retroactiva": fecha local hoy + tope 7 días atrás.
function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function minDateRetroactive() {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Máximo que un pago puede pasar del restante (vuelto de un billete grande).
// Por encima, casi seguro escribieron bolívares en vez de dólares.
const MAX_OVERPAY = 100;

export default function PaymentModal({ cart, rate, processing, start = null, saleClient, userRole, discountAmount = 0, discountPct = 0, onAssociateClient, onConfirm, onConfirmCredit, onBack }) {
  const TODAY = todayLocal();
  const [saleDate, setSaleDate] = useState(TODAY);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const isRetroactive = saleDate !== TODAY;
  const subtotalRef = round2(cart.reduce((sum, item) => sum + Number(item.product.price_ref) * item.qty, 0));
  const discount = round2(discountAmount);
  const baseRef = round2(subtotalRef - discount); // lo que se cobra antes de impuestos
  const hasTasa = !!rate;

  // IVA / IGTF toggles. Rates from app_settings (admin-editable en Config).
  const [hasFactura, setHasFactura] = useState(false);
  const [hasIgtf, setHasIgtf] = useState(false);
  const [ivaRate, setIvaRate] = useState(16);
  const [igtfRate, setIgtfRate] = useState(3);

  useEffect(() => {
    if (!supabase) return;
    (async () => {
      const { data } = await supabase
        .from("app_settings")
        .select("key, value")
        .in("key", ["cantina_iva_rate_pct", "cantina_igtf_rate_pct"]);
      (data || []).forEach((r) => {
        const v = Number(r.value?.value);
        if (!Number.isFinite(v) || v < 0) return;
        if (r.key === "cantina_iva_rate_pct") setIvaRate(v);
        if (r.key === "cantina_igtf_rate_pct") setIgtfRate(v);
      });
    })();
  }, []);

  // Si Factura se apaga, IGTF también (IGTF aplica solo en venta con factura).
  useEffect(() => { if (!hasFactura && hasIgtf) setHasIgtf(false); }, [hasFactura, hasIgtf]);

  const ivaAmount = hasFactura ? round2(baseRef * ivaRate / 100) : 0;
  const igtfAmount = hasIgtf && hasFactura ? round2((baseRef + ivaAmount) * igtfRate / 100) : 0;
  const totalRef = round2(baseRef + ivaAmount + igtfAmount);

  // Mode: mixed (default) | credit | cortesia
  const [mode, setMode] = useState(start === "credit" || start === "cortesia" ? start : "mixed");

  // Mixed payments state
  const [payments, setPayments] = useState([]); // {tmpId, method, amount_ref, reference}
  const [pendingMethod, setPendingMethod] = useState(start === "zelle" ? "zelle" : null); // selected method waiting for amount input
  const [pendingAmount, setPendingAmount] = useState(start === "zelle" ? totalRef.toFixed(2) : "");
  const [pendingRef, setPendingRef] = useState("");
  // null = aún no escogió; "full" = pagar todo en un método; "split" = dividir entre varios
  const [paymentChoice, setPaymentChoice] = useState(start === "split" ? "split" : start === "zelle" ? "full" : null);

  // Overpay handling
  const [overpayAction, setOverpayAction] = useState(null); // 'change' | 'credit'
  const [changeMethod, setChangeMethod] = useState("cash_bs");

  // Credit state
  const [clientSearch, setClientSearch] = useState("");
  const [clients, setClients] = useState([]);
  const [searching, setSearching] = useState(false);
  // Pre-poblar selectedClient con saleClient si ya esta asociado en el header.
  // Asi el usuario NO tiene que volver a buscar al cliente cuando elige Credito.
  const [selectedClient, setSelectedClient] = useState(
    saleClient?.id ? {
      id: saleClient.id,
      full_name: saleClient.name,
      cedula: saleClient.cedula || null,
    } : null
  );
  const [clientDebts, setClientDebts] = useState({});
  const [clientLimits, setClientLimits] = useState({}); // {clientId: credit_limit_ref}
  const [creditNotes, setCreditNotes] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [manualClientName, setManualClientName] = useState("");
  const [useManualClient, setUseManualClient] = useState(false);

  // Loyalty client picker (separate from credit)
  const [loyaltyPickerOpen, setLoyaltyPickerOpen] = useState(false);
  const [loyaltySearch, setLoyaltySearch] = useState("");
  const [loyaltyResults, setLoyaltyResults] = useState([]);
  const [loyaltySearching, setLoyaltySearching] = useState(false);
  const [loyaltyAttaching, setLoyaltyAttaching] = useState(false);

  const paidSum = useMemo(() => round2(payments.reduce((s, p) => s + Number(p.amount_ref || 0), 0)), [payments]);
  const remaining = round2(totalRef - paidSum);
  const overpay = round2(paidSum - totalRef);
  const isCredit = mode === "credit";
  const isCortesia = mode === "cortesia";
  const isMixed = mode === "mixed";

  // Reset overpay action if no longer overpaying
  useEffect(() => {
    if (overpay <= 0.01 && overpayAction) setOverpayAction(null);
  }, [overpay, overpayAction]);

  // Search clients debounce
  const searchClients = useCallback(async (query) => {
    const norm = (query || "").trim().replace(/\s+/g, " ");
    if (norm.length < 2 || !supabase) { setClients([]); return; }
    setSearching(true);
    let data = [];
    try {
      const res = await supabase.rpc("search_clients", { query: norm });
      data = res.data || [];
    } catch (e) { console.error("[CREDIT SEARCH] error:", e); }
    if (data) {
      setClients(data);
      const ids = data.map((c) => c.id);
      if (ids.length > 0) {
        const [creditsRes, limitsRes] = await Promise.all([
          supabase
            .from("cantina_credits")
            .select("client_id, original_amount_ref, paid_amount_ref")
            .in("client_id", ids)
            .in("status", ["pending", "partial"]),
          supabase
            .from("clients")
            .select("id, credit_limit_ref")
            .in("id", ids),
        ]);
        const debts = {};
        (creditsRes.data || []).forEach((c) => {
          debts[c.client_id] = (debts[c.client_id] || 0) + (Number(c.original_amount_ref) - Number(c.paid_amount_ref || 0));
        });
        setClientDebts(debts);
        const limits = {};
        (limitsRes.data || []).forEach((c) => { limits[c.id] = Number(c.credit_limit_ref) || 0; });
        setClientLimits(limits);
      }
    }
    setSearching(false);
  }, []);

  useEffect(() => {
    if (!isCredit) return;
    const timer = setTimeout(() => searchClients(clientSearch), 300);
    return () => clearTimeout(timer);
  }, [clientSearch, isCredit, searchClients]);

  // Cargar límite + deuda del cliente seleccionado (cubre el caso en que
  // viene pre-poblado desde saleClient sin pasar por search_clients).
  useEffect(() => {
    if (!isCredit || !selectedClient?.id || !supabase) return;
    const cid = selectedClient.id;
    if (clientLimits[cid] != null && clientDebts[cid] != null) return;
    (async () => {
      const [creditsRes, limitRes] = await Promise.all([
        supabase
          .from("cantina_credits")
          .select("original_amount_ref, paid_amount_ref")
          .eq("client_id", cid)
          .in("status", ["pending", "partial"]),
        supabase
          .from("clients")
          .select("credit_limit_ref")
          .eq("id", cid)
          .maybeSingle(),
      ]);
      const debt = (creditsRes.data || []).reduce(
        (s, c) => s + (Number(c.original_amount_ref) - Number(c.paid_amount_ref || 0)),
        0
      );
      setClientDebts((d) => ({ ...d, [cid]: debt }));
      setClientLimits((l) => ({ ...l, [cid]: Number(limitRes.data?.credit_limit_ref) || 0 }));
    })();
  }, [isCredit, selectedClient?.id, clientLimits, clientDebts]);

  // Loyalty picker
  const searchLoyaltyClients = useCallback(async (query) => {
    const norm = (query || "").trim().replace(/\s+/g, " ");
    if (norm.length < 2 || !supabase) {
      setLoyaltyResults([]); setLoyaltySearching(false); return;
    }
    setLoyaltySearching(true);
    try {
      const { data } = await supabase.rpc("search_clients", { query: norm });
      setLoyaltyResults(data || []);
    } catch { setLoyaltyResults([]); }
    setLoyaltySearching(false);
  }, []);

  useEffect(() => {
    if (!loyaltyPickerOpen) return;
    const timer = setTimeout(() => searchLoyaltyClients(loyaltySearch), 300);
    return () => clearTimeout(timer);
  }, [loyaltySearch, loyaltyPickerOpen, searchLoyaltyClients]);

  const attachLoyaltyClient = async (c) => {
    if (loyaltyAttaching || !onAssociateClient) return;
    setLoyaltyAttaching(true);
    try {
      const { data } = await supabase.rpc("get_client_profile", { client_id_param: c.id });
      const profile = data?.[0];
      onAssociateClient({
        id: c.id,
        name: profile?.full_name || c.full_name || "Cliente",
        cedula: profile?.cedula || c.cedula || null,
        points: Number(profile?.loyalty_points || 0),
        discount: profile?.cantina_discount_id ? {
          id: profile.cantina_discount_id,
          name: profile.cantina_discount_name,
          pct: Number(profile.cantina_discount_pct || 0),
        } : null,
      });
    } catch {
      onAssociateClient({ id: c.id, name: c.full_name || "Cliente", cedula: c.cedula || null, points: 0 });
    }
    setLoyaltyPickerOpen(false); setLoyaltySearch(""); setLoyaltyResults([]);
    setLoyaltyAttaching(false);
  };

  const detachLoyaltyClient = () => {
    if (onAssociateClient) onAssociateClient(null);
    setLoyaltyPickerOpen(false); setLoyaltySearch(""); setLoyaltyResults([]);
  };

  // Mixed payments helpers
  const startAddPayment = (methodId) => {
    setPendingMethod(methodId);
    // En modo "split" el staff escribe el monto manualmente para dividir;
    // en modo "full" (o cuando ya hay pagos cargados) pre-llenamos con el resto.
    const prefill = paymentChoice === "split" ? "" : (remaining > 0 ? remaining.toFixed(2) : "0");
    setPendingAmount(prefill);
    setPendingRef("");
  };

  const cancelAddPayment = () => {
    setPendingMethod(null); setPendingAmount(""); setPendingRef("");
  };

  const commitAddPayment = () => {
    const amt = round2(Number(pendingAmount));
    if (!Number.isFinite(amt) || amt <= 0) {
      alert("Monto inválido");
      return;
    }
    if (amt > Math.max(remaining, 0) + MAX_OVERPAY) {
      alert(`$${amt.toFixed(2)} es mucho más de lo que falta ($${Math.max(remaining, 0).toFixed(2)}). El monto va en dólares, no en bolívares.`);
      return;
    }
    const methodObj = MIXED_METHODS.find((m) => m.id === pendingMethod);
    if (methodObj?.needsRef && !pendingRef.trim()) {
      alert(`Referencia requerida para ${methodObj.label}`);
      return;
    }
    setPayments((prev) => [
      ...prev,
      {
        tmpId: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        method: pendingMethod,
        amount_ref: amt,
        reference: pendingRef.trim() || null,
      },
    ]);
    cancelAddPayment();
  };

  const removePayment = (tmpId) => {
    setPayments((prev) => prev.filter((p) => p.tmpId !== tmpId));
  };

  const switchToCredit = () => {
    setMode("credit"); setHasFactura(false);
    setPayments([]); cancelAddPayment(); setOverpayAction(null); setPaymentChoice(null);
  };

  const switchToCortesia = () => {
    if (!saleClient?.id) {
      alert("Asocia un cliente antes de dar cortesía.");
      return;
    }
    setMode("cortesia"); setHasFactura(false);
    setPayments([]); cancelAddPayment(); setOverpayAction(null); setPaymentChoice(null);
  };

  const switchToMixed = () => {
    setMode("mixed");
    setSelectedClient(null); setManualClientName(""); setUseManualClient(false);
  };

  // Si el staff elimina todos los pagos y no quedan pendientes, devolver la
  // opción de re-elegir Total / Dividir para no atrapar al usuario en split.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; } // respeta con qué se abrió
    if (payments.length === 0 && !pendingMethod) setPaymentChoice(null);
  }, [payments.length, pendingMethod]);

  // canConfirm + razon: si no se puede, explicar al staff por que (mejor que un boton mudo)
  const confirmBlockReason = (() => {
    if (processing) return "Procesando...";
    if (isCredit) {
      if (!(selectedClient || (useManualClient && manualClientName.trim()))) {
        return "Selecciona o agrega un cliente para registrar el crédito";
      }
      // Verificar tope de crédito si tenemos cliente registrado (no aplica
      // a "Cliente no registrado" porque no podemos rastrear deuda histórica).
      if (selectedClient?.id) {
        const limit = Number(clientLimits[selectedClient.id]) || 0;
        const debt = Number(clientDebts[selectedClient.id]) || 0;
        const available = limit - debt;
        if (limit > 0 && totalRef > available + 0.01) {
          return `Excede el límite de crédito: disponible $${available.toFixed(2)} (límite $${limit.toFixed(2)}, debe $${debt.toFixed(2)})`;
        }
      }
      return null;
    }
    if (isCortesia) {
      if (!saleClient?.id) return "Asocia un cliente antes de dar cortesía";
      return null;
    }
    // Mixed
    if (payments.length === 0) return "Agrega al menos un pago";
    if (paidSum < totalRef - 0.01) return `Falta $${(totalRef - paidSum).toFixed(2)} por cubrir`;
    if (overpay > 0.01) {
      if (!overpayAction) return "Elige qué hacer con el sobrepago: vuelto o crédito a cuenta";
      if (overpayAction === "credit" && !saleClient?.id) return "Asocia cliente para dejar sobrepago como crédito";
      if (overpayAction === "change" && !changeMethod) return "Elige cómo entregar el vuelto";
    }
    return null;
  })();
  const canConfirm = !confirmBlockReason;

  const handleConfirm = () => {
    if (!canConfirm) return;
    if (isCredit) {
      const clientId = selectedClient?.id || null;
      const clientName = selectedClient
        ? (selectedClient.full_name || "").trim().replace(/\s+/g, " ")
        : manualClientName.trim();
      onConfirmCredit({ clientId, clientName, notes: creditNotes, dueDate: dueDate || null, sale_date: saleDate });
      return;
    }
    if (isCortesia) {
      // Single-payment cortesia
      onConfirm({
        payments: [{ method: "cortesia", amount_ref: totalRef, reference: null }],
        legacy_method: "cortesia",
        sale_date: saleDate,
      });
      return;
    }
    // Mixed
    const finalPayments = payments.map((p) => ({
      method: p.method, amount_ref: round2(p.amount_ref), reference: p.reference,
    }));
    let change = null;
    if (overpay > 0.01) {
      if (overpayAction === "change") {
        change = { kind: "cash", amount: overpay, method: changeMethod };
      } else if (overpayAction === "credit") {
        change = { kind: "credit", amount: overpay, client_id: saleClient?.id, client_name: saleClient?.name };
      }
    }
    const distinctMethods = [...new Set(finalPayments.map((p) => p.method))];
    const legacy = distinctMethods.length === 1 ? distinctMethods[0] : "mixed";
    onConfirm({
      payments: finalPayments,
      change,
      legacy_method: legacy,
      tax: {
        has_factura: hasFactura,
        iva_amount_ref: ivaAmount,
        igtf_amount_ref: igtfAmount,
        total_with_tax_ref: totalRef,
      },
      sale_date: saleDate,
    });
  };

  return (
    <div className="fixed inset-0 bg-brand-cream-light z-40 flex flex-col">
      <div className="bg-white border-b border-stone-200 px-4 py-3 flex items-center gap-3 flex-wrap">
        <button onClick={onBack} disabled={processing} className="p-2 rounded-lg hover:bg-stone-100 text-stone-500 disabled:opacity-30">
          <ArrowLeft size={20} />
        </button>
        <h2 className="font-display font-semibold text-xl text-stone-800">Método de pago</h2>
        <div className="ml-auto flex items-center gap-2">
          {!showDatePicker ? (
            <button
              onClick={() => setShowDatePicker(true)}
              disabled={processing}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                isRetroactive
                  ? "bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100"
                  : "bg-stone-50 border-stone-200 text-stone-500 hover:bg-stone-100"
              } disabled:opacity-50`}
              title="Cambiar fecha de la venta (hasta 7 días atrás)"
            >
              <Calendar size={14} />
              {isRetroactive ? `📅 ${new Date(saleDate + "T12:00:00").toLocaleDateString("es-VE")}` : "Hoy"}
            </button>
          ) : (
            <div className="flex items-center gap-1 bg-amber-50 border border-amber-300 rounded-lg px-2 py-1">
              <input
                type="date"
                value={saleDate}
                min={minDateRetroactive()}
                max={TODAY}
                onChange={(e) => setSaleDate(e.target.value || TODAY)}
                className="bg-transparent text-sm font-medium text-stone-700 px-1 focus:outline-none cursor-pointer"
              />
              <button onClick={() => { setSaleDate(TODAY); setShowDatePicker(false); }}
                className="ml-1 px-2 py-0.5 text-xs text-brand hover:bg-amber-100 rounded font-medium">
                Hoy
              </button>
              <button onClick={() => setShowDatePicker(false)}
                className="px-1.5 text-stone-500 hover:bg-amber-100 rounded-lg">
                ✓
              </button>
            </div>
          )}
        </div>
      </div>
      {isRetroactive && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-800 flex items-center gap-2">
          <AlertCircle size={14} className="shrink-0" />
          <span>
            Esta venta se registrará con fecha{" "}
            <strong>{new Date(saleDate + "T12:00:00").toLocaleDateString("es-VE", { weekday: "long", day: "numeric", month: "long" })}</strong>.
            Se va a marcar como "venta retroactiva" en la nota.
          </span>
        </div>
      )}

      {/* Loyalty client picker */}
      <div className="bg-white border-b border-stone-200 px-4 py-3">
        <div className="max-w-lg mx-auto">
          {saleClient ? (
            <div className="flex items-start justify-between gap-3 bg-gold/5 border border-gold/20 rounded-lg p-3">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] uppercase tracking-wider text-gold font-medium">Cliente asociado</p>
                <p className="text-sm font-bold text-stone-800 truncate">
                  {saleClient.id ? <ClientLink clientId={saleClient.id} name={saleClient.name} /> : saleClient.name}
                </p>
                <p className="text-[11px] text-stone-500">{saleClient.cedula ? `CI: ${saleClient.cedula}` : "Sin cédula"}</p>
                <p className="text-xs text-gold font-medium mt-0.5">{Number(saleClient.points || 0).toLocaleString()} pts</p>
              </div>
              <div className="flex flex-col gap-1 shrink-0">
                <button onClick={() => { onAssociateClient(null); setLoyaltyPickerOpen(true); }} className="text-xs text-brand hover:underline">Cambiar</button>
                <button onClick={detachLoyaltyClient} className="text-xs text-stone-400 hover:text-red-500">Quitar</button>
              </div>
            </div>
          ) : !loyaltyPickerOpen ? (
            <button onClick={() => setLoyaltyPickerOpen(true)} disabled={processing}
              className="w-full py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 text-sm font-medium hover:text-brand transition-colors flex items-center justify-center gap-2 disabled:opacity-50">
              <User size={14} /> Agregar cliente para puntos
            </button>
          ) : (
            <div className="space-y-2">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <input type="text" value={loyaltySearch}
                  onChange={(e) => setLoyaltySearch(e.target.value)}
                  placeholder="Buscar por nombre o cédula..."
                  className="w-full border border-stone-300 rounded-lg pl-9 pr-9 py-2 text-sm focus:border-brand focus:outline-none"
                  autoFocus />
                {loyaltySearching && <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-stone-400" />}
              </div>
              {loyaltySearch.length >= 2 && !loyaltySearching && loyaltyResults.length === 0 && (
                <p className="text-xs text-stone-400 text-center py-2">Sin resultados</p>
              )}
              {loyaltyResults.length > 0 && (
                <div className="border border-stone-200 rounded-lg overflow-hidden max-h-48 overflow-auto">
                  {loyaltyResults.map((c) => (
                    <button key={c.id} onClick={() => attachLoyaltyClient(c)} disabled={loyaltyAttaching}
                      className="w-full text-left px-3 py-2 hover:bg-stone-50 border-b border-stone-100 last:border-0 disabled:opacity-50">
                      <p className="text-sm font-medium text-stone-700">{c.full_name || "?"}</p>
                      {c.cedula && <p className="text-[11px] text-stone-400">CI: {c.cedula}</p>}
                    </button>
                  ))}
                </div>
              )}
              <button onClick={() => { setLoyaltyPickerOpen(false); setLoyaltySearch(""); setLoyaltyResults([]); }}
                className="text-xs text-stone-400 hover:text-stone-600">Cancelar</button>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 max-w-lg mx-auto w-full">
        {/* Order summary */}
        <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4">
          <p className="text-xs text-stone-500 font-medium mb-2">Resumen de venta</p>
          <div className="space-y-1 mb-3">
            {cart.map((item) => (
              <div key={item.product.id} className="flex items-center justify-between text-sm gap-2">
                <span className="text-stone-600 flex items-center gap-1.5">
                  <ProductImage product={item.product} size={20} /> {item.qty}x {item.product.name}
                </span>
                <span className="font-medium">${(Number(item.product.price_ref) * item.qty).toFixed(2)}</span>
              </div>
            ))}
          </div>
          <div className="border-t border-stone-100 pt-2 space-y-1">
            {(hasFactura || discount > 0) && (
              <div className="flex justify-between items-baseline text-sm">
                <span className="text-stone-500">Subtotal</span>
                <span className="text-stone-700">${subtotalRef.toFixed(2)}</span>
              </div>
            )}
            {discount > 0 && (
              <div className="flex justify-between items-baseline text-sm text-green-700">
                <span>Descuento -{discountPct}%</span>
                <span>-${discount.toFixed(2)}</span>
              </div>
            )}
            {hasFactura && (
              <>
                <div className="flex justify-between items-baseline text-sm">
                  <span className="text-stone-500">IVA ({ivaRate}%)</span>
                  <span className="text-stone-700">${ivaAmount.toFixed(2)}</span>
                </div>
                {hasIgtf && (
                  <div className="flex justify-between items-baseline text-sm">
                    <span className="text-stone-500">IGTF ({igtfRate}%)</span>
                    <span className="text-stone-700">${igtfAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="border-t border-stone-100 pt-1" />
              </>
            )}
            <div className="flex justify-between items-baseline">
              <span className="text-sm text-stone-500">Total</span>
              <span className="font-display text-2xl font-semibold text-brand">${totalRef.toFixed(2)}</span>
            </div>
            {hasTasa && (
              <div className="text-right">
                <p className="text-sm font-semibold text-stone-700">{formatREFsec(totalRef, rate)}</p>
                <p className="text-xs text-stone-400">{formatBs(totalRef, rate.usd)}</p>
              </div>
            )}
          </div>

          {/* Toggles Factura/IGTF (solo en pago, no en credito/cortesia) */}
          {isMixed && (
            <div className="border-t border-stone-100 pt-3 mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setHasFactura((v) => !v)}
                disabled={processing}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border-2 text-xs font-bold transition-all ${
                  hasFactura
                    ? "border-brand bg-brand/5 text-brand"
                    : "border-stone-200 bg-white text-stone-500 hover:border-stone-300"
                }`}
              >
                <FileText size={14} />
                Factura · IVA {ivaRate}%
                {hasFactura && <CheckCircle size={12} className="ml-auto" />}
              </button>
              <button
                type="button"
                onClick={() => setHasIgtf((v) => !v)}
                disabled={processing || !hasFactura}
                title={!hasFactura ? "Activa Factura primero (IGTF aplica solo con factura)" : ""}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border-2 text-xs font-bold transition-all ${
                  hasIgtf
                    ? "border-brand bg-brand/5 text-brand"
                    : "border-stone-200 bg-white text-stone-500 hover:border-stone-300"
                } ${!hasFactura ? "opacity-40 cursor-not-allowed" : ""}`}
              >
                <Receipt size={14} />
                IGTF {igtfRate}% · USD
                {hasIgtf && <CheckCircle size={12} className="ml-auto" />}
              </button>
            </div>
          )}
        </div>

        {/* Mode tabs */}
        <div className="flex gap-2 mb-4">
          <button onClick={switchToMixed} disabled={processing}
            className={`flex-1 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
              isMixed ? "bg-brand text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
            }`}>Pago</button>
          <button onClick={switchToCredit} disabled={processing}
            className={`flex-1 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
              isCredit ? "bg-brand text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
            }`}>Crédito</button>
          {/* Manager+: gerente/admin/owner pueden registrar cortesia (CLAUDE.md requirement). */}
          {["admin", "owner", "gerente"].includes(userRole) && (
            <button onClick={switchToCortesia} disabled={processing}
              className={`flex-1 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
                isCortesia ? "bg-gold text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
              }`}>Cortesía</button>
          )}
        </div>

        {/* MIXED payments builder */}
        {isMixed && (
          <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4 space-y-3">
            {/* Restante / overpay summary */}
            <div className="bg-stone-50 rounded-lg p-3">
              <div className="flex justify-between text-xs">
                <span className="text-stone-500">Pagado</span>
                <span className="font-semibold text-stone-700">${paidSum.toFixed(2)}</span>
              </div>
              {remaining > 0.01 ? (
                <div className="flex justify-between text-sm font-bold mt-1">
                  <span className="text-amber-700">Restante</span>
                  <span className="text-amber-700">${remaining.toFixed(2)}</span>
                </div>
              ) : overpay > 0.01 ? (
                <div className="flex justify-between text-sm font-bold mt-1">
                  <span className="text-blue-700">Sobrepago</span>
                  <span className="text-blue-700">${overpay.toFixed(2)}</span>
                </div>
              ) : (
                <div className="flex justify-between text-sm font-bold mt-1">
                  <span className="text-green-700">Saldado</span>
                  <span className="text-green-700">✓</span>
                </div>
              )}
            </div>

            {/* Paso 1: elegir Pagar Total o Dividir cuando aún no hay pagos */}
            {!pendingMethod && remaining > 0.01 && payments.length === 0 && paymentChoice === null && (
              <div className="space-y-2">
                <p className="text-[10px] uppercase tracking-wider text-stone-500 font-bold">¿Cómo va a pagar?</p>
                <div className="grid grid-cols-2 gap-2">
                  <button onClick={() => setPaymentChoice("full")} disabled={processing}
                    className="flex items-center justify-center gap-2 py-4 px-3 rounded-lg border-2 border-brand bg-brand/5 text-brand text-sm font-bold hover:bg-brand/10 transition-all">
                    <CheckCircle size={16} />
                    <span>Pagar Total<br /><span className="text-xs font-normal">${totalRef.toFixed(2)}</span></span>
                  </button>
                  <button onClick={() => setPaymentChoice("split")} disabled={processing}
                    className="flex items-center justify-center gap-2 py-4 px-3 rounded-lg border-2 border-stone-300 bg-white text-stone-700 text-sm font-bold hover:border-brand hover:bg-brand/5 transition-all">
                    <Split size={16} />
                    <span>Dividir Pago<br /><span className="text-xs font-normal text-stone-500">varios métodos</span></span>
                  </button>
                </div>
              </div>
            )}

            {/* Paso 2: grid de métodos (cuando ya eligió Total/Dividir o cuando está mid-flow) */}
            {!pendingMethod && remaining > 0.01 && (paymentChoice !== null || payments.length > 0) && (
              <div className="space-y-2">
                {paymentChoice === "split" && payments.length === 0 && (
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="uppercase tracking-wider text-stone-500 font-bold flex items-center gap-1">
                      <Split size={10} /> Dividiendo · escribe el monto de cada parte
                    </span>
                    <button onClick={() => setPaymentChoice(null)} className="text-stone-400 hover:text-stone-600 normal-case tracking-normal underline">cambiar</button>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {MIXED_METHODS.map((m) => (
                    <button key={m.id} onClick={() => startAddPayment(m.id)} disabled={processing}
                      className="flex items-center gap-2 py-3 px-3 rounded-lg border-2 border-stone-200 bg-white text-sm font-medium text-stone-700 hover:border-brand hover:bg-brand/5 transition-all">
                      <span className="text-xl">{m.icon}</span>
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Pending payment input */}
            {pendingMethod && (() => {
              const m = MIXED_METHODS.find((x) => x.id === pendingMethod);
              return (
                <div className="border-2 border-brand/30 rounded-lg p-3 bg-brand/5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-brand flex items-center gap-1.5">
                      <span>{m?.icon}</span> {m?.label}
                    </span>
                    <button onClick={cancelAddPayment} className="text-xs text-stone-500 hover:text-stone-700">Cancelar</button>
                  </div>
                  <div>
                    <label className="text-[10px] uppercase tracking-wider text-stone-500 font-medium block mb-1">Monto en dólares ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      autoFocus
                      value={pendingAmount}
                      onChange={(e) => setPendingAmount(e.target.value)}
                      className="w-full border border-stone-300 rounded-lg px-3 py-2 text-base font-medium focus:border-brand focus:outline-none"
                    />
                    {hasTasa && Number(pendingAmount) > 0 && (
                      <p className="text-xs text-stone-500 mt-1">Equivale a {formatBs(pendingAmount, rate.usd)}</p>
                    )}
                  </div>
                  {(m?.needsRef || m?.acceptsRef) && (
                    <div>
                      <label className="text-[10px] uppercase tracking-wider text-stone-500 font-medium block mb-1">
                        Referencia {!m.needsRef && <span className="normal-case tracking-normal text-stone-400">(opcional)</span>}
                      </label>
                      <input
                        type="text"
                        maxLength={20}
                        value={pendingRef}
                        onChange={(e) => setPendingRef(e.target.value)}
                        placeholder={m.refHint || `Ref. ${m.label}`}
                        className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm focus:border-brand focus:outline-none"
                      />
                    </div>
                  )}
                  <button onClick={commitAddPayment}
                    className="w-full py-2 bg-brand text-white rounded-lg text-sm font-bold hover:bg-brand-dark flex items-center justify-center gap-1.5">
                    <Plus size={14} /> Agregar pago
                  </button>
                </div>
              );
            })()}

            {/* Pagos agregados */}
            {payments.length > 0 && (
              <div className="border-t border-stone-100 pt-3">
                <p className="text-[10px] uppercase tracking-wider text-stone-500 font-bold mb-2">Pagos agregados</p>
                <div className="space-y-1.5">
                  {payments.map((p) => {
                    const m = MIXED_METHODS.find((x) => x.id === p.method);
                    return (
                      <div key={p.tmpId} className="flex items-center gap-2 px-2 py-1.5 bg-stone-50 rounded-lg">
                        <span className="text-base">{m?.icon}</span>
                        <span className="text-sm text-stone-700 flex-1">
                          {m?.label || p.method}
                          {p.reference && <span className="text-stone-400 ml-1">· {p.reference}</span>}
                        </span>
                        <span className="text-sm font-bold text-stone-800">${Number(p.amount_ref).toFixed(2)}</span>
                        <button
                          onClick={() => removePayment(p.tmpId)}
                          className="text-stone-400 hover:text-red-500 hover:bg-red-50 active:bg-red-100 rounded-lg min-w-[40px] min-h-[40px] flex items-center justify-center"
                          aria-label="Eliminar pago"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Overpay choice */}
            {overpay > 0.01 && (
              <div className="border-t border-stone-100 pt-3 space-y-2">
                <p className="text-xs font-bold text-stone-700">Que hacer con el sobrepago de ${overpay.toFixed(2)}?</p>
                <div className="grid grid-cols-2 gap-2">
                  <button onClick={() => setOverpayAction("change")}
                    className={`py-2 px-3 rounded-lg border-2 text-xs font-bold transition-all ${
                      overpayAction === "change" ? "border-brand bg-brand/5 text-brand" : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
                    }`}>
                    Dar vuelto
                  </button>
                  <button onClick={() => setOverpayAction("credit")} disabled={!saleClient?.id}
                    className={`py-2 px-3 rounded-lg border-2 text-xs font-bold transition-all disabled:opacity-30 ${
                      overpayAction === "credit" ? "border-brand bg-brand/5 text-brand" : "border-stone-200 bg-white text-stone-600 hover:border-stone-300"
                    }`}>
                    Credito a cuenta
                  </button>
                </div>
                {overpayAction === "change" && (
                  <div>
                    <label className="text-[10px] uppercase tracking-wider text-stone-500 font-medium block mb-1">Metodo de devolucion</label>
                    <select
                      value={changeMethod}
                      onChange={(e) => setChangeMethod(e.target.value)}
                      className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      {MIXED_METHODS.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </select>
                  </div>
                )}
                {overpayAction === "credit" && saleClient?.id && (
                  <p className="text-xs text-stone-500">Se acreditara ${overpay.toFixed(2)} a {saleClient.name}.</p>
                )}
                {!saleClient?.id && overpayAction === null && (
                  <p className="text-[11px] text-stone-400 italic">Asocia cliente para opcion "Credito a cuenta"</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* CORTESIA hint */}
        {isCortesia && saleClient?.id && (
          <div className="bg-gold/5 border border-gold/30 rounded-xl p-4 mb-4">
            <p className="text-stone-700 font-medium">
              Vas a regalar ${totalRef.toFixed(2)} a {(saleClient.name || "").trim().replace(/\s+/g, " ")}.
            </p>
            <p className="text-xs text-stone-500 mt-1">
              No entra dinero a la caja. La venta queda registrada como cortesía. No se otorgan puntos.
            </p>
          </div>
        )}

        {/* CREDIT form */}
        {isCredit && (() => {
          // ¿Saleclient ya viene asociado desde el header? Si sí, ocultar
          // todo el buscador duplicado y solo mostrar la card del cliente.
          const isPreSelectedFromHeader = !!(saleClient?.id && selectedClient?.id === saleClient.id);
          const limit = selectedClient?.id ? (Number(clientLimits[selectedClient.id]) || 0) : 0;
          const debt = selectedClient?.id ? (Number(clientDebts[selectedClient.id]) || 0) : 0;
          const available = limit - debt;
          const exceedsLimit = selectedClient?.id && limit > 0 && totalRef > available + 0.01;
          return (
          <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4 space-y-3">
            <p className="text-xs font-medium text-stone-500">Cliente para el crédito</p>
            {isPreSelectedFromHeader ? (
              // Cliente ya asociado en el header — vista compacta + cambiar
              <div className="bg-brand/5 border border-brand/20 rounded-lg p-3 flex items-center justify-between">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-brand truncate">{(selectedClient.full_name || "?").trim().replace(/\s+/g, " ")}</p>
                  {selectedClient.cedula && <p className="text-xs text-stone-500">CI: {selectedClient.cedula}</p>}
                </div>
                <button onClick={() => { setSelectedClient(null); setClientSearch(""); }} className="text-xs text-stone-500 hover:text-stone-700 px-2 py-1 rounded-lg hover:bg-stone-100">Cambiar</button>
              </div>
            ) : !useManualClient ? (
              <>
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                  <input type="text" value={clientSearch}
                    onChange={(e) => { setClientSearch(e.target.value); setSelectedClient(null); }}
                    placeholder="Buscar por nombre o cédula..."
                    className="w-full border border-stone-300 rounded-lg pl-9 pr-3 py-2.5 text-sm focus:border-brand focus:outline-none"
                    autoFocus />
                  {searching && <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-stone-400" />}
                </div>
                {clients.length > 0 && !selectedClient && (
                  <div className="border border-stone-200 rounded-lg overflow-hidden max-h-48 overflow-auto">
                    {clients.map((c) => (
                      <button key={c.id} onClick={() => {
                        setSelectedClient(c);
                        setClientSearch("");
                        setClients([]);
                        if (!saleClient?.id && onAssociateClient && c?.id) {
                          attachLoyaltyClient(c);
                        }
                      }}
                        className="w-full text-left px-3 py-2.5 hover:bg-stone-50 border-b border-stone-100 last:border-0 flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium text-stone-700">{(c.full_name || "?").trim().replace(/\s+/g, " ")}</p>
                          {c.cedula && <p className="text-xs text-stone-400">CI: {c.cedula}</p>}
                        </div>
                        {clientDebts[c.id] > 0 && (
                          <span className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-medium flex items-center gap-1">
                            <AlertCircle size={10} /> Debe ${clientDebts[c.id].toFixed(2)}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
                {selectedClient && (
                  <div className="bg-brand/5 border border-brand/20 rounded-lg p-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-brand">{(selectedClient.full_name || "?").trim().replace(/\s+/g, " ")}</p>
                      {selectedClient.cedula && <p className="text-xs text-stone-500">CI: {selectedClient.cedula}</p>}
                    </div>
                    <button onClick={() => { setSelectedClient(null); setClientSearch(""); }} className="text-xs text-stone-400 hover:text-stone-600">Cambiar</button>
                  </div>
                )}
              </>
            ) : (
              <div>
                <label className="text-xs text-stone-500 block mb-1">Nombre del cliente</label>
                <input type="text" value={manualClientName}
                  onChange={(e) => setManualClientName(e.target.value)}
                  placeholder="Nombre completo"
                  className="w-full border border-stone-300 rounded-lg px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
                  autoFocus />
              </div>
            )}
            {/* Crédito disponible — solo para clientes registrados */}
            {selectedClient?.id && limit > 0 && (
              <div className={`rounded-lg p-3 border ${exceedsLimit ? "bg-red-50 border-red-200" : "bg-stone-50 border-stone-200"}`}>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-stone-500">Disponible</span>
                  <span className={`font-bold ${exceedsLimit ? "text-red-700" : "text-brand"}`}>${available.toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between text-[10px] text-stone-400 mt-0.5">
                  <span>Límite ${limit.toFixed(2)}</span>
                  {debt > 0 && <span>Debe ${debt.toFixed(2)}</span>}
                </div>
                {exceedsLimit && (
                  <p className="text-[11px] text-red-700 mt-1.5 flex items-center gap-1">
                    <AlertCircle size={11} /> Esta venta (${totalRef.toFixed(2)}) excede el disponible
                  </p>
                )}
              </div>
            )}
            {!isPreSelectedFromHeader && (
              <button onClick={() => { setUseManualClient(!useManualClient); setSelectedClient(null); setClientSearch(""); setManualClientName(""); }}
                className="text-xs text-brand hover:underline">
                {useManualClient ? "Buscar cliente registrado" : "Cliente no registrado"}
              </button>
            )}
            {(selectedClient || (useManualClient && manualClientName.trim())) && (
              <div className="space-y-3 pt-2 border-t border-stone-100">
                <div>
                  <label className="text-xs text-stone-500 block mb-1">Fecha límite (opcional)</label>
                  <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)}
                    className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm focus:border-brand focus:outline-none" />
                </div>
                <div>
                  <label className="text-xs text-stone-500 block mb-1">Notas (opcional)</label>
                  <input type="text" value={creditNotes} onChange={(e) => setCreditNotes(e.target.value)}
                    placeholder="Notas del crédito"
                    className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm focus:border-brand focus:outline-none" />
                </div>
              </div>
            )}
          </div>
          );
        })()}
      </div>

      <div className="bg-white border-t border-stone-200 p-4">
        <div className="max-w-lg mx-auto space-y-2">
          {confirmBlockReason && !processing && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center">
              {confirmBlockReason}
            </p>
          )}
          <button
            onClick={handleConfirm}
            disabled={!canConfirm}
            className="w-full py-4 rounded-xl bg-brand text-white font-bold text-base disabled:opacity-30 hover:bg-brand-dark active:scale-[0.98] transition-all flex items-center justify-center gap-2"
          >
            {processing ? (
              <><Loader2 size={18} className="animate-spin" /> Procesando...</>
            ) : isCredit ? (
              "Confirmar Crédito"
            ) : isCortesia ? (
              "Confirmar Cortesía"
            ) : (
              "Confirmar Venta"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
