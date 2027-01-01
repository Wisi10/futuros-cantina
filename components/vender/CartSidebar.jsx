"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import { Minus, Plus, Trash2, ShoppingCart, Gift, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { formatBs, formatREFsec, ProductImage } from "@/lib/utils";
import PayButtons from "@/components/vender/PayButtons";
import ClientLink from "@/components/shared/ClientLink";

function CartContent({ cart, rate, onUpdateQty, onRemove, payButtons, saleClient, onAddRedemption, totalRef, subtotalRef, discountAmount, discountPct, discountName }) {
  const hasTasa = !!rate;
  const [showRewards, setShowRewards] = useState(false);
  const [rewards, setRewards] = useState([]);
  const [loadingRewards, setLoadingRewards] = useState(false);

  const loadRewards = useCallback(async () => {
    if (!saleClient?.id || !supabase) return;
    setLoadingRewards(true);
    try {
      const { data } = await supabase.rpc("get_redeemable_products", { client_id_param: saleClient.id });
      setRewards(data || []);
    } catch { setRewards([]); }
    setLoadingRewards(false);
  }, [saleClient?.id]);

  useEffect(() => { if (showRewards) loadRewards(); }, [showRewards, loadRewards]);

  return (
    <>
      <div className="flex-1 overflow-auto p-3 space-y-2">
        {cart.length === 0 ? (
          <div className="text-center py-8 text-stone-300">
            <ShoppingCart size={32} className="mx-auto mb-2" />
            <p className="text-xs">Agrega productos</p>
          </div>
        ) : (
          cart.map((item) => {
            const isRedemption = !!item.isRedemption;
            const isFree       = isRedemption;
            const subtotalRef  = isFree ? 0 : Number(item.product.price_ref) * item.qty;
            const kind         = isRedemption ? "redemption" : "regular";
            const keySuffix    = isRedemption ? "_rdm" : "";
            return (
              <div key={item.product.id + keySuffix} className={`rounded-lg p-2.5 ${isFree ? "bg-gold/5 border border-gold/20" : "bg-stone-50"}`}>
                <div className="flex items-start justify-between mb-1.5">
                  <div className="flex items-center gap-1.5 flex-1 pr-1">
                    <ProductImage product={item.product} size={20} />
                    <div>
                      <p className="text-xs font-medium text-stone-700 leading-tight">{item.product.name}</p>
                      {isRedemption && <span className="text-[9px] text-gold font-medium">🎁 GRATIS (canje)</span>}
                    </div>
                  </div>
                  <button onClick={() => onRemove(item.product.id, kind)}
                    className="p-1.5 text-stone-300 hover:text-red-500 transition-colors min-w-[28px] min-h-[28px] flex items-center justify-center">
                    <Trash2 size={14} />
                  </button>
                </div>
                {!isFree && (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => onUpdateQty(item.product.id, -1)}
                        className="w-10 h-10 rounded-lg bg-white border border-stone-200 flex items-center justify-center active:bg-stone-200">
                        <Minus size={16} />
                      </button>
                      <button
                        onClick={() => {
                          const stockMax = item.product.stock_quantity ?? 999;
                          const input = window.prompt(`Cantidad de ${item.product.name} (max ${stockMax}):`, String(item.qty));
                          if (input === null) return;
                          const n = parseInt(input, 10);
                          if (!Number.isFinite(n) || n < 1) return;
                          const newQty = Math.min(n, stockMax);
                          onUpdateQty(item.product.id, newQty - item.qty);
                        }}
                        className="text-sm font-bold w-8 text-center hover:bg-stone-100 rounded-lg py-1 min-h-[40px]"
                        title="Toca para escribir cantidad"
                      >
                        {item.qty}
                      </button>
                      <button onClick={() => onUpdateQty(item.product.id, 1)}
                        disabled={item.qty >= (item.product.stock_quantity ?? 0)}
                        className="w-10 h-10 rounded-lg bg-white border border-stone-200 flex items-center justify-center active:bg-stone-200 disabled:opacity-30">
                        <Plus size={16} />
                      </button>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-bold text-brand">${subtotalRef.toFixed(2)}</p>
                      {hasTasa && (
                        <>
                          <p className="text-[10px] text-stone-600 font-semibold">{formatREFsec(subtotalRef, rate)}</p>
                          <p className="text-[10px] text-stone-400">{formatBs(subtotalRef, rate.usd)}</p>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-stone-200 p-4 space-y-3">
        {saleClient && (saleClient.points || 0) > 0 && onAddRedemption && (
          <div className="relative">
            <button onClick={() => setShowRewards(!showRewards)}
              className="w-full py-2 rounded-lg border-2 border-gold text-gold text-xs font-medium hover:bg-gold/5 transition-colors flex items-center justify-center gap-1.5">
              <Gift size={14} /> Canjear premio ({(saleClient.points || 0).toLocaleString()} pts)
            </button>
            {showRewards && (
              <div className="absolute bottom-full left-0 right-0 mb-1 bg-white border border-stone-100 rounded-2xl shadow-lg max-h-48 overflow-y-auto z-10">
                <div className="p-2">
                  {loadingRewards ? (
                    <p className="text-xs text-stone-400 animate-pulse text-center py-4">Cargando...</p>
                  ) : rewards.length === 0 ? (
                    <p className="text-xs text-stone-400 text-center py-4">Sin premios disponibles</p>
                  ) : (
                    rewards.map(r => (
                      <button key={r.id} onClick={() => { onAddRedemption(r); setShowRewards(false); }}
                        className="w-full flex items-center gap-2 p-2 rounded-lg hover:bg-stone-50 transition-colors text-left">
                        <ProductImage product={r} size={28} className="rounded-lg" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-stone-800 truncate">{r.name}</p>
                          <p className="text-[10px] text-gold">{r.redemption_cost_points} pts</p>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div>
          {discountAmount > 0 && (
            <>
              <div className="flex justify-between items-baseline text-xs text-stone-500 mb-1">
                <span>Subtotal</span>
                <span className="font-medium">${subtotalRef.toFixed(2)}</span>
              </div>
              <div className="flex justify-between items-baseline text-xs text-green-700 mb-1.5">
                <span>Descuento {discountName ? `(${discountName})` : ""} -{discountPct}%</span>
                <span className="font-medium">-${discountAmount.toFixed(2)}</span>
              </div>
            </>
          )}
          <div className="flex justify-between items-baseline">
            <span className="text-xs text-stone-500">Total</span>
            <span className="text-xl font-bold text-brand">${totalRef.toFixed(2)}</span>
          </div>
          {hasTasa && (
            <div className="text-right space-y-0">
              <p className="text-sm text-stone-700 font-bold">{formatREFsec(totalRef, rate)}</p>
              <p className="text-xs text-stone-400">{formatBs(totalRef, rate.usd)}</p>
            </div>
          )}
        </div>
        {payButtons}
      </div>
    </>
  );
}

export default function CartSidebar({ cart, rate, onUpdateQty, onRemove, onQuickPay, onOpenPayment, processing, userRole, saleClient, onAddRedemption, subtotalRef: subtotalProp, discountAmount: discountAmountProp, discountPct: discountPctProp }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const subtotalRef = subtotalProp != null
    ? subtotalProp
    : cart.reduce((sum, item) => sum + Number(item.product.price_ref) * item.qty, 0);
  const discountAmount = Number(discountAmountProp || 0);
  const discountPct = Number(discountPctProp || 0);
  const totalRef = Math.max(0, subtotalRef - discountAmount);
  const discountName = saleClient?.discount?.name || null;
  const itemCount = cart.reduce((s, i) => s + i.qty, 0);

  const payButtons = (left = null) => (
    <PayButtons disabled={itemCount === 0} processing={processing} userRole={userRole} left={left}
      onQuickPay={(m) => { setMobileOpen(false); onQuickPay(m); }}
      onOpenPayment={(start) => { setMobileOpen(false); onOpenPayment(start); }} />
  );

  // Body scroll lock when bottom sheet is open
  useEffect(() => {
    if (mobileOpen) {
      document.body.style.overflow = "hidden";
      return () => { document.body.style.overflow = ""; };
    }
  }, [mobileOpen]);

  return (
    <>
      {/* Desktop: fixed sidebar */}
      <div className="hidden md:flex w-[280px] bg-white border-l border-stone-200 flex-col h-full shrink-0">
        <div className="px-4 py-3 border-b border-stone-200">
          <h2 className="font-bold text-sm text-stone-700 flex items-center gap-2">
            <ShoppingCart size={16} /> Orden actual
            {itemCount > 0 && <span className="ml-auto bg-brand/10 text-brand text-xs px-2 py-0.5 rounded-full">{itemCount}</span>}
          </h2>
          {saleClient && <p className="text-[10px] text-gold mt-1 font-medium">👤 {saleClient.id ? <ClientLink clientId={saleClient.id} name={saleClient.name} className="text-gold hover:text-gold" /> : saleClient.name} · {(saleClient.points || 0).toLocaleString()} pts</p>}
        </div>
        <CartContent cart={cart} rate={rate} onUpdateQty={onUpdateQty} onRemove={onRemove}
          payButtons={payButtons()} saleClient={saleClient} onAddRedemption={onAddRedemption}
          totalRef={totalRef} subtotalRef={subtotalRef} discountAmount={discountAmount} discountPct={discountPct} discountName={discountName} />
      </div>

      {/* Mobile: FAB + bottom sheet */}
      <div className="md:hidden">
        {/* Total y cobro, justo encima del menú */}
        {!mobileOpen && itemCount > 0 && (
          <div className="fixed left-0 right-0 z-20 bg-white border-t border-stone-200 px-3 pt-2 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]"
            style={{ bottom: "calc(3.75rem + env(safe-area-inset-bottom))" }}>
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="text-xs text-stone-500">{rate ? `${formatREFsec(totalRef, rate)} · ${formatBs(totalRef, rate.usd)}` : ""}</span>
              <span className="font-display text-2xl font-semibold text-brand">${totalRef.toFixed(2)}</span>
            </div>
            {payButtons(
              <button onClick={() => setMobileOpen(true)} className="min-h-[40px] text-sm font-semibold text-brand underline">
                Ver orden ({itemCount})
              </button>
            )}
          </div>
        )}

        {/* Bottom sheet overlay */}
        {mobileOpen && (
          <>
            <div className="fixed inset-0 bg-black/40 z-40" onClick={() => setMobileOpen(false)} />
            <div className="fixed bottom-0 left-0 right-0 z-50 bg-white rounded-t-2xl shadow-xl flex flex-col"
              style={{ maxHeight: "85vh" }}>
              <div className="flex items-center justify-between px-4 py-3 border-b border-stone-200 shrink-0">
                <h2 className="font-bold text-sm text-stone-700 flex items-center gap-2">
                  <ShoppingCart size={16} /> Orden actual
                  {itemCount > 0 && <span className="ml-auto bg-brand/10 text-brand text-xs px-2 py-0.5 rounded-full">{itemCount}</span>}
                </h2>
                {saleClient && <p className="text-[10px] text-gold font-medium ml-2">👤 {saleClient.id ? <ClientLink clientId={saleClient.id} name={saleClient.name} className="text-gold hover:text-gold" /> : saleClient.name}</p>}
                <button onClick={() => setMobileOpen(false)} className="p-1.5 hover:bg-stone-100 rounded-lg ml-2">
                  <X size={18} className="text-stone-400" />
                </button>
              </div>
              <CartContent cart={cart} rate={rate} onUpdateQty={onUpdateQty} onRemove={onRemove}
                payButtons={payButtons()}
                saleClient={saleClient} onAddRedemption={onAddRedemption}
                totalRef={totalRef} subtotalRef={subtotalRef} discountAmount={discountAmount} discountPct={discountPct} discountName={discountName} />
            </div>
          </>
        )}
      </div>
    </>
  );
}
