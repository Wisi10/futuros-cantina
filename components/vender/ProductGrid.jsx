"use client";
import { useState, useMemo } from "react";
import { Search, X } from "lucide-react";
import { formatBs, calcREFsec, ProductImage } from "@/lib/utils";
import { effectiveThreshold } from "@/lib/stockHelpers";

const TOP = "Más vendidos";
const ALL = "Todo";
const TOP_COUNT = 20;

export default function ProductGrid({ products, cart, rate, onAdd, lowStockThreshold = 5, displayCurrency = "usd", popularity = {} }) {
  const [activeCategory, setActiveCategory] = useState(TOP);
  const [search, setSearch] = useState("");

  const categories = useMemo(() => {
    const count = {};
    products.forEach((p) => { const c = p.category || "Otro"; count[c] = (count[c] || 0) + 1; });
    return [TOP, ...Object.keys(count).sort((a, b) => count[b] - count[a]), ALL];
  }, [products]);

  const cartMap = {};
  cart.forEach((item) => { cartMap[item.product.id] = (cartMap[item.product.id] || 0) + item.qty; });

  // La búsqueda es global: con texto, ignora la categoría activa.
  // Orden: más pedidos (últimos 30 días) primero, alfabético como desempate.
  const searchActive = search.trim().length > 0;
  const filtered = useMemo(() => {
    const plain = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const sorted = [...products].sort((a, b) =>
      (popularity[b.id] || 0) - (popularity[a.id] || 0) || (a.name || "").localeCompare(b.name || ""));
    if (searchActive) return sorted.filter((p) => plain(p.name).includes(plain(search.trim())));
    if (activeCategory === ALL) return sorted;
    if (activeCategory === TOP) {
      const top = sorted.filter((p) => popularity[p.id] > 0).slice(0, TOP_COUNT);
      return top.length > 0 ? top : sorted; // sin datos de ventas: todo
    }
    return sorted.filter((p) => (p.category || "Otro") === activeCategory);
  }, [products, popularity, searchActive, search, activeCategory]);

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <div className="sticky top-0 z-10 bg-brand-cream-light px-3 md:px-4 pt-3 pb-2 space-y-2 border-b border-stone-200">
        <div className="relative">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar producto"
            className="w-full min-h-[44px] border border-stone-300 rounded-xl pl-10 pr-11 text-base focus:border-brand focus:outline-none bg-white"
          />
          {search && (
            <button onClick={() => setSearch("")} aria-label="Borrar búsqueda"
              className="absolute right-0 top-0 w-11 h-11 flex items-center justify-center text-stone-500">
              <X size={18} />
            </button>
          )}
        </div>
        <div className="flex gap-2 overflow-x-auto scrollbar-hide -mx-3 px-3 md:-mx-4 md:px-4">
          {categories.map((cat) => {
            const on = !searchActive && activeCategory === cat;
            return (
              <button key={cat} aria-pressed={on}
                onClick={() => { setActiveCategory(cat); setSearch(""); }}
                className={`shrink-0 min-h-[44px] px-4 rounded-full border text-sm font-semibold transition-colors ${
                  on ? "bg-brand border-brand text-white" : "bg-white border-stone-200 text-stone-700"
                }`}>
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-3 md:p-4">
        <div className="grid grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5 md:gap-3">
          {filtered.map((product) => {
            const stock = product.stock_quantity ?? 0;
            const alertThreshold = effectiveThreshold(product, lowStockThreshold);
            const outOfStock = stock <= 0;
            const lowStock = stock > 0 && stock <= alertThreshold;
            const inCart = cartMap[product.id] || 0;
            return (
              <button
                key={product.id}
                onClick={() => !outOfStock && onAdd(product)}
                disabled={outOfStock}
                className={`relative bg-white rounded-xl border-2 p-2 flex flex-col items-center text-center transition-all ${
                  outOfStock
                    ? "opacity-40 cursor-not-allowed border-[#e5e5e5] pointer-events-none"
                    : "border-[#e5e5e5] hover:border-brand hover:shadow-md active:scale-[0.97] cursor-pointer"
                }`}
              >
                {/* Cart badge — pointer-events-none para que el tap caiga en el producto */}
                {inCart > 0 && (
                  <div className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-brand text-brand-cream text-[10px] font-bold flex items-center justify-center shadow z-10 pointer-events-none">
                    {inCart}
                  </div>
                )}

                <div className="mb-1 w-full h-20 sm:h-28 flex items-center justify-center overflow-hidden"><ProductImage product={product} size="100%" className="rounded-lg !object-contain" /></div>

                <p className="font-semibold text-[13px] text-stone-800 leading-tight mb-0.5 line-clamp-2 w-full text-center">
                  {product.name}
                </p>
                {searchActive && (
                  <p className="text-[8px] text-stone-400 line-clamp-1 w-full">
                    {product.category || "Otro"}
                  </p>
                )}

                {/* Precios side-by-side: principal ($ USD o REF según toggle) + Bs */}
                <div className="flex flex-wrap items-baseline justify-center gap-x-1.5 gap-y-0.5 w-full leading-none">
                  <span className="text-[15px] font-bold text-brand">
                    {displayCurrency === "ref"
                      ? `REF ${(calcREFsec(product.price_ref, rate) ?? 0).toFixed(2)}`
                      : `$${Number(product.price_ref).toFixed(2)}`}
                  </span>
                  {rate && (
                    <span className="text-[10px] text-stone-500 font-medium whitespace-nowrap">
                      {formatBs(product.price_ref, rate.usd)}
                    </span>
                  )}
                </div>

                {/* Stock badge */}
                <div className="mt-1">
                  {outOfStock ? (
                    <span className="inline-block text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-[#fef2f2] text-[#dc2626]">
                      Sin stock
                    </span>
                  ) : lowStock ? (
                    <span className="inline-block text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-[#fef3c7] text-[#d97706]">
                      Quedan {stock}
                    </span>
                  ) : (
                    <span className="inline-block text-[11px] font-medium px-1.5 py-0.5 rounded-full bg-[#dcfce7] text-[#16a34a]">
                      Hay {stock}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {filtered.length === 0 && (
          <div className="text-center py-12 text-stone-400 text-sm">
            {search.trim() ? `Sin resultados para "${search}"` : "No hay productos en esta categoría"}
          </div>
        )}
      </div>
    </div>
  );
}
