"use client";
import { useState, useMemo } from "react";
import { Search } from "lucide-react";
import { formatBs, calcREFsec, ProductImage } from "@/lib/utils";
import { effectiveThreshold } from "@/lib/stockHelpers";

export default function ProductGrid({ products, cart, rate, onAdd, lowStockThreshold = 5, displayCurrency = "usd", popularity = {} }) {
  const [view, setView] = useState("categories");
  const [activeCategory, setActiveCategory] = useState(null);
  const [search, setSearch] = useState("");

  // Build categories from products — prefer first product with photo per category
  const categoryData = {};
  products.forEach((p) => {
    const cat = p.category || "Otro";
    if (!categoryData[cat]) {
      categoryData[cat] = { count: 0, emoji: p.emoji || "🍽️", photo_url: p.photo_url || null };
    }
    if (!categoryData[cat].photo_url && p.photo_url) {
      categoryData[cat].photo_url = p.photo_url;
    }
    categoryData[cat].count++;
  });
  const categories = Object.entries(categoryData).sort((a, b) => b[1].count - a[1].count);

  // Cart lookup
  const cartMap = {};
  cart.forEach((item) => {
    cartMap[item.product.id] = item.qty;
  });

  const handleCategoryTap = (cat) => {
    setActiveCategory(cat);
    setSearch("");
    setView("products");
  };

  const handleShowAll = () => {
    setActiveCategory(null);
    setSearch("");
    setView("products");
  };

  const handleBack = () => {
    setView("categories");
    setActiveCategory(null);
    setSearch("");
  };

  // Search es GLOBAL: si hay texto, ignora la categoría activa y busca en
  // todos los productos. Sin texto, filtra por activeCategory como antes.
  const searchActive = search.trim().length > 0;
  const filteredRaw = useMemo(() => {
    if (searchActive) {
      const q = search.toLowerCase();
      return products.filter((p) => p.name.toLowerCase().includes(q));
    }
    return activeCategory
      ? products.filter((p) => (p.category || "Otro") === activeCategory)
      : products;
  }, [products, searchActive, search, activeCategory]);

  // Orden: más pedidos (últimos 30d) primero, alfabético como tiebreak.
  // Productos sin ventas en la ventana caen al final.
  const filtered = useMemo(() => {
    return [...filteredRaw].sort((a, b) => {
      const aQty = popularity[a.id] || 0;
      const bQty = popularity[b.id] || 0;
      if (bQty !== aQty) return bQty - aQty;
      return (a.name || "").localeCompare(b.name || "");
    });
  }, [filteredRaw, popularity]);

  // ── Category Grid (fills entire available space) ──
  if (view === "categories") {
    return (
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <div className="flex-1 overflow-auto p-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {categories.map(([cat, data]) => (
              <button
                key={cat}
                onClick={() => handleCategoryTap(cat)}
                className="bg-white rounded-2xl border-2 border-[#e5e5e5] flex flex-col items-center justify-center gap-2 cursor-pointer transition-all hover:border-brand hover:shadow-md hover:-translate-y-0.5 active:scale-[0.97]"
                style={{ padding: "26px 14px", minHeight: 180 }}
              >
                <ProductImage product={{ photo_url: data.photo_url, emoji: data.emoji }} size={72} className="rounded-lg" />
                <span className="text-[14px] font-bold text-[#1a1a1a]">{cat}</span>
                <span className="text-[10px] text-[#a3a3a3]">{data.count} productos</span>
              </button>
            ))}

            {/* Ver todos */}
            <button
              onClick={handleShowAll}
              className="bg-white rounded-2xl border-2 border-[#e5e5e5] flex flex-col items-center justify-center gap-2 cursor-pointer transition-all hover:border-brand hover:shadow-md hover:-translate-y-0.5 active:scale-[0.97]"
              style={{ padding: "26px 14px", minHeight: 180 }}
            >
              <span className="text-[64px] leading-none">🔍</span>
              <span className="text-[14px] font-bold text-[#1a1a1a]">Ver todos</span>
              <span className="text-[10px] text-[#a3a3a3]">{products.length} productos</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Product Grid — llena el espacio disponible. Dashboard colapsable abajo no compite. ──
  const headerCat = activeCategory ? categoryData[activeCategory] : null;

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
      {/* Header with back button + search — tablet-friendly touch targets */}
      <div className="flex items-center gap-2 md:gap-3 px-3 md:px-4 py-2.5 md:py-3 border-b border-stone-200 bg-white shrink-0 flex-wrap md:flex-nowrap">
        <button
          onClick={handleBack}
          className="flex items-center gap-1.5 text-sm font-semibold text-brand rounded-lg px-3 py-2 bg-brand-cream hover:bg-stone-200 transition-colors shrink-0 min-h-[40px]"
        >
          ← Categorías
        </button>
        <div className="flex items-center gap-1.5 text-sm text-stone-600 shrink-0">
          {searchActive ? (
            <><span>🔍</span><span className="font-bold text-sm">Resultados</span></>
          ) : headerCat ? (
            <><ProductImage product={{ photo_url: headerCat.photo_url, emoji: headerCat.emoji }} size={20} /><span className="font-bold text-sm">{activeCategory}</span></>
          ) : (
            <><span>🔍</span><span className="font-bold text-sm">Todos</span></>
          )}
          <span className="text-stone-400 text-xs">({filtered.length})</span>
        </div>
        <div className="flex-1 max-w-full md:max-w-xs ml-auto relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={activeCategory ? "Buscar en todas las categorías..." : "Buscar..."}
            className="w-full border border-stone-200 rounded-lg pl-9 pr-3 py-2 text-sm focus:border-brand focus:outline-none bg-white"
          />
        </div>
      </div>

      {/* Products grid — llena el alto disponible, scroll interno si rebosa */}
      <div className="flex-1 overflow-auto p-3 md:p-4 min-h-0">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 md:gap-3">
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

                <div className="mb-1"><ProductImage product={product} size={128} className="rounded-lg" /></div>

                <p className="font-semibold text-[11px] text-stone-800 leading-tight mb-0.5 line-clamp-2 w-full text-center">
                  {product.name}
                </p>
                {searchActive && (
                  <p className="text-[8px] text-stone-400 line-clamp-1 w-full">
                    {product.category || "Otro"}
                  </p>
                )}

                {/* Precios side-by-side: principal ($ USD o REF según toggle) + Bs */}
                <div className="flex flex-wrap items-baseline justify-center gap-x-1.5 gap-y-0.5 w-full leading-none">
                  <span className="text-[13px] font-bold text-brand">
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
                    <span className="inline-block text-[8px] font-bold px-1.5 py-0.5 rounded-full bg-[#fef2f2] text-[#dc2626]">
                      Sin stock
                    </span>
                  ) : lowStock ? (
                    <span className="inline-block text-[8px] font-bold px-1.5 py-0.5 rounded-full bg-[#fef3c7] text-[#d97706]">
                      Quedan {stock}
                    </span>
                  ) : (
                    <span className="inline-block text-[8px] font-medium px-1.5 py-0.5 rounded-full bg-[#dcfce7] text-[#16a34a]">
                      stk {stock}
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
