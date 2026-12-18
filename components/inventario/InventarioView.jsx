"use client";
import React, { useState, useEffect, useCallback } from "react";
import { Package, Search, AlertTriangle, PackageX, DollarSign, Truck, ChevronDown, ChevronUp, Camera, Upload, Plus, Trash2, ArrowUpDown, History, FileText } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { uploadProductPhoto, ProductImage, calculateProfitability } from "@/lib/utils";
import StockAdjustModal from "./StockAdjustModal";
import RestockForm from "./RestockForm";
import CreateProductModal from "./CreateProductModal";
import ProductDetailModal from "./ProductDetailModal";
import RecipeEditor from "./RecipeEditor";
import DeleteProductModal from "./DeleteProductModal";
import PorPagarView from "./PorPagarView";

// Stock en formato humano: 3000 g → "3 kg", 250 ml → "250 ml", 1500 ml → "1.5 L".
// Auto-promueve a métrica mayor cuando >= 1000.
function formatStockDisplay(stock, unitLabel) {
  const n = Number(stock || 0);
  const label = (unitLabel || "").toLowerCase();
  if (!label) return n.toLocaleString();
  if (label === "g" && n >= 1000) {
    const kg = n / 1000;
    return `${kg.toLocaleString("es-VE", { maximumFractionDigits: 2 })} kg`;
  }
  if (label === "ml" && n >= 1000) {
    const l = n / 1000;
    return `${l.toLocaleString("es-VE", { maximumFractionDigits: 2 })} L`;
  }
  return `${n.toLocaleString()} ${unitLabel}`;
}

// Costo per-unidad escalado a métrica mayor para reporting.
// $0.0146/g → "$14.60 /kg". Para u o sin unidad usa el valor crudo.
function formatCostDisplay(cost, unitLabel) {
  const c = Number(cost || 0);
  const l = (unitLabel || "u").toLowerCase();
  if (l === "g") return `$${(c * 1000).toFixed(2)} /kg`;
  if (l === "ml") return `$${(c * 1000).toFixed(2)} /L`;
  return `$${c.toFixed(c < 0.1 ? 4 : 2)}`;
}

export default function InventarioView({ user, rate }) {
  const [scope, setScope] = useState("productos"); // "productos" | "materia" | "eventos"
  const [subTab, setSubTab] = useState("stock");
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [adjusting, setAdjusting] = useState(null);
  const [recipeEditing, setRecipeEditing] = useState(null);
  const [detailProduct, setDetailProduct] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState("todos");
  const [kpiFilter, setKpiFilter] = useState(null); // "sin_stock" | "stock_bajo" | null
  const [restocks, setRestocks] = useState([]);
  const [expandedSupplier, setExpandedSupplier] = useState(null);
  const [uploading, setUploading] = useState(null); // product id being uploaded
  const [photoSearch, setPhotoSearch] = useState("");
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [sortKey, setSortKey] = useState(null); // null = orden original (stock asc)
  const [sortDir, setSortDir] = useState("asc"); // asc | desc
  const isAdmin = user?.cantinaRole === "gerente" || user?.cantinaRole === "owner" || user?.cantinaRole === "admin";

  const toggleSort = (key) => {
    if (sortKey === key) {
      if (sortDir === "asc") setSortDir("desc");
      else { setSortKey(null); setSortDir("asc"); } // tercer click resetea
    } else {
      setSortKey(key); setSortDir("asc");
    }
  };

  const SortHeader = ({ k, label, align = "left" }) => {
    const active = sortKey === k;
    return (
      <button
        onClick={() => toggleSort(k)}
        className={`inline-flex items-center gap-1 hover:text-brand transition-colors w-full ${align === "right" ? "justify-end" : align === "center" ? "justify-center" : ""}`}
      >
        <span>{label}</span>
        {active ? (
          sortDir === "asc" ? <ChevronUp size={11} /> : <ChevronDown size={11} />
        ) : (
          <ArrowUpDown size={10} className="opacity-30" />
        )}
      </button>
    );
  };

  const [recipesByProduct, setRecipesByProduct] = useState({}); // {productId: [{name, qty, unit}]}

  const loadProducts = useCallback(async () => {
    if (!supabase) return;
    let q = supabase.from("products").select("*").eq("active", true).order("stock_quantity", { ascending: true });
    if (scope === "productos") {
      // POS-sellable: producto + plato + bebida_preparada (todo lo que aparece en Vender)
      q = q.in("type", ["producto", "plato", "bebida_preparada"]);
    } else if (scope === "materia") {
      q = q.eq("type", "materia_prima");
    } else if (scope === "eventos") {
      q = q.eq("type", "servicio");
    }
    const { data } = await q;
    if (data) setProducts(data);

    // Cargar recetas si estamos en productos (para mostrar ingredientes inline)
    if (scope === "productos" && data) {
      const recipeProductIds = data.filter(p => p.has_recipe).map(p => p.id);
      if (recipeProductIds.length > 0) {
        const [recipesRes, rawRes] = await Promise.all([
          supabase.from("product_recipes").select("product_id, ingredient_id, quantity, unit").in("product_id", recipeProductIds),
          supabase.from("products").select("id, name").eq("type", "materia_prima"),
        ]);
        const rawMap = {};
        (rawRes.data || []).forEach(r => { rawMap[r.id] = r.name; });
        const map = {};
        (recipesRes.data || []).forEach(r => {
          if (!map[r.product_id]) map[r.product_id] = [];
          map[r.product_id].push({
            name: rawMap[r.ingredient_id] || "(?)",
            qty: Number(r.quantity || 0),
            unit: r.unit || "",
          });
        });
        setRecipesByProduct(map);
      } else {
        setRecipesByProduct({});
      }
    } else {
      setRecipesByProduct({});
    }
    setLoading(false);
  }, [scope]);

  const loadRestocks = useCallback(async () => {
    if (!supabase) return;
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const dateStr = thirtyDaysAgo.toISOString().split("T")[0];
    const { data } = await supabase
      .from("cantina_restocks")
      .select("*")
      .gte("restock_date", dateStr)
      .order("restock_date", { ascending: false });
    if (data) setRestocks(data);
  }, []);

  useEffect(() => {
    loadProducts();
    loadRestocks();
  }, [loadProducts, loadRestocks]);

  // Reset subtab if scope is eventos and user was in entrada
  useEffect(() => {
    if (scope === "eventos" && subTab === "entrada") setSubTab("stock");
  }, [scope, subTab]);

  // Categories from products
  const categories = ["todos", ...new Set(products.map((p) => p.category || "Otro"))];

  // KPIs
  // Excluir has_recipe del conteo — disponibilidad sale de ingredientes
  const sinStockCount = products.filter((p) => !p.has_recipe && Number(p.stock_quantity || 0) <= 0).length;
  const stockBajoCount = products.filter((p) => {
    if (p.has_recipe) return false;
    const stock = Number(p.stock_quantity || 0);
    return stock > 0 && stock <= (p.low_stock_alert || 10);
  }).length;
  const valorTotal = products.reduce(
    (sum, p) => sum + Number(p.stock_quantity || 0) * Number(p.cost_ref || 0), 0
  );
  const pagadoProveedores = restocks.reduce(
    (sum, r) => sum + Number(r.total_cost_ref || 0), 0
  );

  // Filtering
  const filtered = (() => {
    const list = products.filter((p) => {
      // Platos / bebidas preparadas (has_recipe) no se contabilizan por stock_quantity
      // propio — la disponibilidad sale de los ingredientes.
      if (kpiFilter === "sin_stock") {
        if (p.has_recipe) return false;
        if (Number(p.stock_quantity || 0) > 0) return false;
      }
      if (kpiFilter === "stock_bajo") {
        if (p.has_recipe) return false;
        const stock = Number(p.stock_quantity || 0);
        if (!(stock > 0 && stock <= (p.low_stock_alert || 10))) return false;
      }
      if (selectedCategory !== "todos" && (p.category || "Otro") !== selectedCategory) return false;
      if (search && !p.name.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
    if (!sortKey) return list;
    const dir = sortDir === "asc" ? 1 : -1;
    const cmp = (a, b) => {
      let av, bv;
      switch (sortKey) {
        case "name": av = (a.name || "").toLowerCase(); bv = (b.name || "").toLowerCase(); break;
        case "category": av = (a.category || "").toLowerCase(); bv = (b.category || "").toLowerCase(); break;
        case "stock": av = Number(a.stock_quantity || 0); bv = Number(b.stock_quantity || 0); break;
        case "alert": av = Number(a.low_stock_alert || 10); bv = Number(b.low_stock_alert || 10); break;
        case "cost": av = Number(a.cost_ref || 0); bv = Number(b.cost_ref || 0); break;
        case "margin": {
          const ma = Number(a.price_ref || 0) > 0 ? ((Number(a.price_ref) - Number(a.cost_ref || 0)) / Number(a.price_ref)) : -Infinity;
          const mb = Number(b.price_ref || 0) > 0 ? ((Number(b.price_ref) - Number(b.cost_ref || 0)) / Number(b.price_ref)) : -Infinity;
          av = ma; bv = mb; break;
        }
        case "status": {
          const sa = Number(a.stock_quantity || 0);
          const sb = Number(b.stock_quantity || 0);
          // sin_stock=0 < bajo=1 < ok=2
          av = sa <= 0 ? 0 : sa <= (a.low_stock_alert || 10) ? 1 : 2;
          bv = sb <= 0 ? 0 : sb <= (b.low_stock_alert || 10) ? 1 : 2;
          break;
        }
        default: return 0;
      }
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    };
    return [...list].sort(cmp);
  })();

  const totalValue = filtered.reduce(
    (sum, p) => sum + Number(p.stock_quantity || 0) * Number(p.cost_ref || 0), 0
  );

  const rowBg = (p) => {
    // Platos / bebidas preparadas no tienen stock propio — su disponibilidad
    // depende de los ingredientes. No marcar la fila de rojo/amarillo.
    if (p.has_recipe) return "";
    const stock = Number(p.stock_quantity || 0);
    if (stock <= 0) return "bg-red-50";
    if (stock <= (p.low_stock_alert || 10)) return "bg-yellow-50";
    return "";
  };

  const stockBadge = (p) => {
    if (p.has_recipe) {
      return <span className="text-[10px] font-medium text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded-full">Por receta</span>;
    }
    const stock = Number(p.stock_quantity || 0);
    if (stock <= 0) return <span className="text-[10px] font-medium text-red-600 bg-red-100 px-1.5 py-0.5 rounded-full">Sin stock</span>;
    if (stock <= (p.low_stock_alert || 10)) return <span className="text-[10px] font-medium text-yellow-700 bg-yellow-100 px-1.5 py-0.5 rounded-full">Bajo</span>;
    return <span className="text-[10px] font-medium text-green-700 bg-green-100 px-1.5 py-0.5 rounded-full">OK</span>;
  };

  const handleKpiClick = (filter) => {
    if (kpiFilter === filter) {
      setKpiFilter(null);
    } else {
      setKpiFilter(filter);
      setSelectedCategory("todos");
    }
  };

  const handleCategoryClick = (cat) => {
    setSelectedCategory(cat);
    setKpiFilter(null);
  };

  // Supplier breakdown
  const supplierData = {};
  restocks.forEach((r) => {
    const supplier = r.supplier || "Sin proveedor";
    if (!supplierData[supplier]) {
      supplierData[supplier] = { total: 0, count: 0, items: {} };
    }
    supplierData[supplier].total += Number(r.total_cost_ref || 0);
    supplierData[supplier].count++;
    const items = r.items || [];
    items.forEach((item) => {
      const name = item.name || "?";
      supplierData[supplier].items[name] = (supplierData[supplier].items[name] || 0) + (item.qty || 0);
    });
  });
  const suppliers = Object.entries(supplierData).sort((a, b) => b[1].total - a[1].total);

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-6 pt-6 pb-3 shrink-0">
        <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
          <h1 className="font-display font-semibold text-brand text-xl flex items-center gap-2">
            <Package size={20} /> Inventario
          </h1>
          <button
            onClick={() => setCreateModalOpen(true)}
            className="px-3 py-2 bg-brand text-white rounded-lg text-xs font-medium hover:bg-brand-dark transition-colors flex items-center gap-1.5"
          >
            <Plus size={14} /> Crear producto
          </button>
        </div>
        {/* Scope toggle: productos / materia prima / eventos */}
        <div className="flex gap-1 mb-2 border-b border-stone-200">
          <button
            onClick={() => setScope("productos")}
            className={`px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition-colors border-b-2 ${
              scope === "productos" ? "border-brand text-brand" : "border-transparent text-stone-500 hover:text-stone-700"
            }`}
          >
            Productos
          </button>
          <button
            onClick={() => setScope("materia")}
            className={`px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition-colors border-b-2 ${
              scope === "materia" ? "border-brand text-brand" : "border-transparent text-stone-500 hover:text-stone-700"
            }`}
          >
            Materia Prima
          </button>
          <button
            onClick={() => setScope("eventos")}
            className={`px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition-colors border-b-2 ${
              scope === "eventos" ? "border-brand text-brand" : "border-transparent text-stone-500 hover:text-stone-700"
            }`}
          >
            Eventos
          </button>
        </div>
        {scope === "eventos" && (
          <p className="text-xs text-stone-500 mb-2">Items utilizados en eventos / combos cumpleaños. No se compran como inventario físico.</p>
        )}
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={() => setSubTab("stock")}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              subTab === "stock" ? "bg-brand text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
            }`}
          >
            Stock actual
          </button>
          {scope !== "eventos" && (
            <button
              onClick={() => setSubTab("entrada")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                subTab === "entrada" ? "bg-brand text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
              }`}
            >
              Registrar entrada
            </button>
          )}
          <button
            onClick={() => setSubTab("fotos")}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
              subTab === "fotos" ? "bg-brand text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
            }`}
          >
            <Camera size={14} /> Fotos
          </button>
          <button
            onClick={() => setSubTab("historial")}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
              subTab === "historial" ? "bg-brand text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
            }`}
          >
            <History size={14} /> Historial
          </button>
          <button
            onClick={() => setSubTab("por_pagar")}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
              subTab === "por_pagar" ? "bg-brand text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
            }`}
          >
            <FileText size={14} /> Por Pagar
          </button>
        </div>
      </div>

      {/* Sub-tab content */}
      {subTab === "stock" && (
        <div className="flex-1 overflow-auto px-6 pb-6 space-y-4">
          {loading ? (
            <p className="text-sm text-stone-400 animate-pulse py-8 text-center">Cargando...</p>
          ) : (
            <>
              {/* KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  onClick={() => handleKpiClick("sin_stock")}
                  className={`bg-white rounded-xl border p-3 text-left transition-all hover:shadow-md ${
                    kpiFilter === "sin_stock" ? "border-brand ring-1 ring-brand" : "border-[#e5e5e5]"
                  }`}
                >
                  <div className="flex items-center gap-2 mb-2">
                    <PackageX size={16} className="text-stone-400" />
                    <span className="text-[11px] text-[#a3a3a3] font-medium">Sin stock</span>
                  </div>
                  <p className={`text-xl font-extrabold ${sinStockCount > 0 ? "text-[#dc2626]" : "text-stone-400"}`}>
                    {sinStockCount}
                  </p>
                  <p className="text-[11px] text-[#a3a3a3]">productos</p>
                </button>

                <button
                  onClick={() => handleKpiClick("stock_bajo")}
                  className={`bg-white rounded-xl border p-3 text-left transition-all hover:shadow-md ${
                    kpiFilter === "stock_bajo" ? "border-brand ring-1 ring-brand" : "border-[#e5e5e5]"
                  }`}
                >
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle size={16} className="text-stone-400" />
                    <span className="text-[11px] text-[#a3a3a3] font-medium">Stock bajo</span>
                  </div>
                  <p className={`text-xl font-extrabold ${stockBajoCount > 0 ? "text-[#dc2626]" : "text-stone-400"}`}>
                    {stockBajoCount}
                  </p>
                  <p className="text-[11px] text-[#a3a3a3]">productos</p>
                </button>

                {isAdmin && (
                  <div className="bg-white rounded-xl border border-[#e5e5e5] p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <DollarSign size={16} className="text-stone-400" />
                      <span className="text-[11px] text-[#a3a3a3] font-medium">Valor total</span>
                    </div>
                    <p className="text-xl font-extrabold text-[#1a1a1a]">
                      ${valorTotal.toFixed(2)}
                    </p>
                    <p className="text-[11px] text-[#a3a3a3]">inventario</p>
                  </div>
                )}

                {isAdmin && (
                  <div className="bg-white rounded-xl border border-[#e5e5e5] p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <Truck size={16} className="text-stone-400" />
                      <span className="text-[11px] text-[#a3a3a3] font-medium">Pagado a proveedores</span>
                    </div>
                    <p className="text-xl font-extrabold text-[#1a1a1a]">
                      ${pagadoProveedores.toFixed(2)}
                    </p>
                    <p className="text-[11px] text-[#a3a3a3]">ultimos 30d</p>
                  </div>
                )}
              </div>

              {/* Category filter buttons */}
              <div className="flex gap-2 overflow-x-auto scrollbar-hide pb-1">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => handleCategoryClick(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors border ${
                      selectedCategory === cat && !kpiFilter
                        ? "bg-brand text-brand-cream border-brand"
                        : "bg-white text-[#525252] border-[#e5e5e5] hover:bg-stone-50"
                    }`}
                  >
                    {cat === "todos" ? "Todos" : cat}
                  </button>
                ))}
              </div>

              {/* Search */}
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar producto..."
                  className="w-full border border-stone-300 rounded-lg pl-9 pr-3 py-2 text-sm focus:border-brand focus:outline-none bg-white"
                />
              </div>

              {/* Active filter indicator */}
              {kpiFilter && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-stone-500">
                    Filtro: <span className="font-semibold text-brand">{kpiFilter === "sin_stock" ? "Sin stock" : "Stock bajo"}</span>
                  </span>
                  <button
                    onClick={() => setKpiFilter(null)}
                    className="text-xs text-brand hover:underline"
                  >
                    Limpiar
                  </button>
                </div>
              )}

              {/* Product table */}
              <div className="bg-white rounded-2xl border border-stone-100 overflow-hidden">
                <div className="overflow-x-auto"><table className="w-full text-sm min-w-[500px]">
                  <thead>
                    <tr className="bg-stone-50 text-stone-500 text-xs">
                      <th className="text-left px-3 py-2 font-medium"><SortHeader k="name" label="Producto" /></th>
                      <th className="text-left px-3 py-2 font-medium"><SortHeader k="category" label="Categoría" /></th>
                      <th className="text-right px-3 py-2 font-medium"><SortHeader k="stock" label="Stock" align="right" /></th>
                      <th className="text-right px-3 py-2 font-medium"><SortHeader k="alert" label="Alerta" align="right" /></th>
                      <th className="text-right px-3 py-2 font-medium"><SortHeader k="cost" label="Costo $" align="right" /></th>
                      <th className="text-right px-3 py-2 font-medium hidden md:table-cell"><SortHeader k="margin" label="Margen" align="right" /></th>
                      <th className="text-center px-3 py-2 font-medium"><SortHeader k="status" label="Estado" align="center" /></th>
                      <th className="text-right px-3 py-2 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((p) => {
                      const profit = calculateProfitability(p.price_ref, p.cost_ref);
                      return (
                      <tr key={p.id} className={`border-t border-stone-100 ${rowBg(p)}`}>
                        <td className="px-3 py-2 font-medium text-stone-800">
                          <button
                            type="button"
                            onClick={() => setDetailProduct(p)}
                            className="flex items-center gap-1.5 text-left hover:text-brand transition-colors"
                          >
                            <ProductImage product={p} size={20} />
                            <span className="hover:underline">{p.name}</span>
                          </button>
                          {scope === "productos" && p.has_recipe && recipesByProduct[p.id]?.length > 0 && (
                            <p className="text-[10px] text-stone-400 mt-0.5 line-clamp-1 max-w-[300px]" title={recipesByProduct[p.id].map(i => `${i.qty}${i.unit ? i.unit : ""} ${i.name}`).join(", ")}>
                              {recipesByProduct[p.id].map(i => `${i.qty}${i.unit ? i.unit : ""} ${i.name}`).join(", ")}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2 text-stone-500 text-xs">{p.category || "—"}</td>
                        <td className="px-3 py-2 text-right font-bold">{p.has_recipe ? <span className="text-stone-400 font-normal">—</span> : formatStockDisplay(p.stock_quantity, p.unit_label)}</td>
                        <td className="px-3 py-2 text-right text-stone-400 text-xs">{p.has_recipe ? "—" : formatStockDisplay(p.low_stock_alert || 10, p.unit_label)}</td>
                        <td className="px-3 py-2 text-right text-stone-500">{formatCostDisplay(p.cost_ref, p.unit_label)}</td>
                        <td className={`px-3 py-2 text-right text-xs hidden md:table-cell font-medium ${profit.color}`}>{profit.display}</td>
                        <td className="px-3 py-2 text-center">{stockBadge(p)}</td>
                        <td className="px-3 py-2 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {scope === "productos" && (
                              <button
                                onClick={() => setRecipeEditing(p)}
                                className={`text-xs hover:underline ${p.has_recipe ? "text-amber-700 font-semibold" : "text-stone-500"}`}
                                title={p.has_recipe ? "Tiene receta" : "Sin receta"}
                              >
                                {p.has_recipe ? "Receta" : "+ Receta"}
                              </button>
                            )}
                            <button
                              onClick={() => setAdjusting(p)}
                              className="text-xs text-brand hover:underline"
                            >
                              Ajustar
                            </button>
                            {isAdmin && (
                              <button
                                onClick={() => setDeleting(p)}
                                className="text-stone-400 hover:text-red-600 transition-colors"
                                title="Eliminar producto"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                    {filtered.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-3 py-8 text-center text-stone-400 text-xs">
                          No hay productos con este filtro
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    {isAdmin && <tr className="border-t-2 border-stone-200 bg-stone-50">
                      <td colSpan={4} className="px-3 py-2 text-sm font-bold text-stone-700 text-right">
                        Valor total inventario:
                      </td>
                      <td className="px-3 py-2 text-right text-sm font-bold text-brand" colSpan={1}>
                        ${totalValue.toFixed(2)}
                      </td>
                      <td colSpan={3}></td>
                    </tr>}
                  </tfoot>
                </table></div>
              </div>

              {/* Supplier section — only when "Todos" and no kpiFilter — admin only (info financiera) */}
              {isAdmin && selectedCategory === "todos" && !kpiFilter && (
                <div className="bg-white rounded-2xl border border-stone-100 overflow-hidden">
                  <div className="px-4 py-3 border-b border-stone-100">
                    <h3 className="text-sm font-bold text-stone-700 flex items-center gap-2">
                      <Truck size={16} /> Compras por proveedor — ultimos 30 dias
                    </h3>
                  </div>

                  {suppliers.length === 0 ? (
                    <div className="px-4 py-8 text-center text-stone-400 text-xs">
                      Sin compras registradas en este periodo
                    </div>
                  ) : (
                    <div className="divide-y divide-stone-100">
                      {suppliers.map(([supplier, data]) => {
                        const topItems = Object.entries(data.items)
                          .sort((a, b) => b[1] - a[1])
                          .slice(0, 3)
                          .map(([name]) => name);
                        const expanded = expandedSupplier === supplier;

                        return (
                          <div key={supplier}>
                            <button
                              onClick={() => setExpandedSupplier(expanded ? null : supplier)}
                              className="w-full px-4 py-3 flex items-center gap-4 text-left hover:bg-stone-50 transition-colors"
                            >
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-stone-800">{supplier}</p>
                                <p className="text-[11px] text-stone-400 truncate">
                                  {topItems.join(", ")}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-sm font-bold text-brand">${data.total.toFixed(2)}</p>
                                <p className="text-[11px] text-stone-400">{data.count} entrada{data.count !== 1 ? "s" : ""}</p>
                              </div>
                              <ChevronDown
                                size={14}
                                className={`text-stone-300 transition-transform shrink-0 ${expanded ? "rotate-180" : ""}`}
                              />
                            </button>

                            {expanded && (
                              <div className="px-4 pb-3 bg-stone-50">
                                <div className="overflow-x-auto"><table className="w-full text-xs min-w-[400px]">
                                  <thead>
                                    <tr className="text-stone-400">
                                      <th className="text-left py-1 font-medium">Fecha</th>
                                      <th className="text-left py-1 font-medium">Items</th>
                                      <th className="text-right py-1 font-medium">Total REF</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {restocks
                                      .filter((r) => (r.supplier || "Sin proveedor") === supplier)
                                      .map((r) => (
                                        <tr key={r.id} className="border-t border-stone-200">
                                          <td className="py-1.5 text-stone-500">{r.restock_date}</td>
                                          <td className="py-1.5 text-stone-600">
                                            {(r.items || []).map((i) => `${i.name} x${i.qty}`).join(", ")}
                                          </td>
                                          <td className="py-1.5 text-right font-semibold text-stone-700">
                                            ${Number(r.total_cost_ref || 0).toFixed(2)}
                                          </td>
                                        </tr>
                                      ))}
                                  </tbody>
                                </table></div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {subTab === "entrada" && (
        <div className="flex-1 overflow-auto px-6 pb-6">
          <RestockForm
            products={products}
            user={user}
            scope={scope}
            onRestocked={loadProducts}
          />
        </div>
      )}

      {subTab === "fotos" && (
        <div className="flex-1 overflow-auto px-6 pb-6">
          <div className="mb-4 relative max-w-xs">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
            <input type="text" value={photoSearch} onChange={e => setPhotoSearch(e.target.value)}
              placeholder="Buscar producto..." className="w-full border border-stone-200 rounded-lg pl-8 pr-3 py-1.5 text-xs focus:border-brand focus:outline-none" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {products
              .filter(p => p.is_cantina)
              .filter(p => !photoSearch || p.name.toLowerCase().includes(photoSearch.toLowerCase()))
              .map(p => (
                <div key={p.id} className="bg-white rounded-xl border-2 border-stone-200 p-3 flex flex-col items-center text-center">
                  {/* Photo or emoji */}
                  <div className="w-20 h-20 rounded-lg bg-stone-100 flex items-center justify-center mb-2 overflow-hidden">
                    {p.photo_url ? (
                      <img src={p.photo_url} alt={p.name} className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-3xl">{p.emoji || "🍽️"}</span>
                    )}
                  </div>
                  <p className="text-[11px] font-medium text-stone-700 leading-tight mb-2 line-clamp-2 w-full">{p.name}</p>
                  <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                    uploading === p.id ? "bg-stone-200 text-stone-400" : p.photo_url ? "bg-stone-100 text-stone-600 hover:bg-stone-200" : "bg-gold/10 text-gold hover:bg-gold/20"
                  }`}>
                    {uploading === p.id ? (
                      "Subiendo..."
                    ) : (
                      <>
                        <Upload size={12} />
                        {p.photo_url ? "Cambiar" : "Subir foto"}
                      </>
                    )}
                    <input type="file" accept="image/*" className="hidden" disabled={uploading === p.id}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file || !supabase) return;
                        setUploading(p.id);
                        try {
                          const url = await uploadProductPhoto(supabase, p.id, file);
                          setProducts(prev => prev.map(prod => prod.id === p.id ? { ...prod, photo_url: url } : prod));
                        } catch (err) {
                          alert("Error subiendo foto: " + err.message);
                        }
                        setUploading(null);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              ))}
          </div>
          {products.filter(p => p.is_cantina).length === 0 && (
            <p className="text-sm text-stone-400 text-center py-8">No hay productos de Comida o Bebida</p>
          )}
        </div>
      )}

      {subTab === "historial" && (
        <div className="flex-1 overflow-auto px-6 pb-6">
          <HistorialView />
        </div>
      )}

      {subTab === "por_pagar" && (
        <div className="flex-1 overflow-auto px-6 pb-6">
          <PorPagarView user={user} rate={rate} />
        </div>
      )}

      {/* Adjust modal */}
      {adjusting && (
        <StockAdjustModal
          product={adjusting}
          user={user}
          onClose={() => setAdjusting(null)}
          onSaved={() => { setAdjusting(null); loadProducts(); }}
        />
      )}

      {/* Recipe editor modal */}
      {recipeEditing && (
        <RecipeEditor
          product={recipeEditing}
          user={user}
          onClose={() => setRecipeEditing(null)}
          onSaved={() => { setRecipeEditing(null); loadProducts(); }}
        />
      )}

      {/* Create product modal — scope cambia el modal según subtab activo */}
      {createModalOpen && (
        <CreateProductModal
          user={user}
          scope={scope === "materia" ? "materia" : "vendible"}
          onClose={() => setCreateModalOpen(false)}
          onCreated={async () => { await loadProducts(); }}
        />
      )}

      {/* Delete product modal */}
      {deleting && (
        <DeleteProductModal
          product={deleting}
          user={user}
          onClose={() => setDeleting(null)}
          onDeleted={() => { setDeleting(null); loadProducts(); }}
        />
      )}

      {/* Product detail modal */}
      {detailProduct && (
        <ProductDetailModal
          product={detailProduct}
          rate={rate}
          onClose={() => setDetailProduct(null)}
          onEdit={(p) => { setDetailProduct(null); setAdjusting(p); }}
          onAdjust={(p) => { setDetailProduct(null); setAdjusting(p); }}
          onRestock={(p) => { setDetailProduct(null); setSubTab("entrada"); }}
        />
      )}
    </div>
  );
}

// === Historial: ultimos movimientos de inventario (sale, restock, adjustment, recipe, event) ===

const MOVEMENT_TYPE_META = {
  sale:                 { label: "Venta",            color: "bg-blue-100 text-blue-700", sign: "-" },
  recipe_consumption:   { label: "Consumo receta",   color: "bg-purple-100 text-purple-700", sign: "-" },
  event_consumption:    { label: "Consumo evento",   color: "bg-sky-100 text-sky-700", sign: "-" },
  adjustment:           { label: "Ajuste",           color: "bg-stone-100 text-stone-700", sign: "±" },
  restock:              { label: "Restock",          color: "bg-green-100 text-green-700", sign: "+" },
  sale_reverse:         { label: "Venta anulada",    color: "bg-amber-100 text-amber-700", sign: "+" },
  recipe_reverse:       { label: "Receta revertida", color: "bg-amber-100 text-amber-700", sign: "+" },
  event_reverse:        { label: "Evento revertido", color: "bg-amber-100 text-amber-700", sign: "+" },
};

function HistorialView() {
  const [movements, setMovements] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [filterType, setFilterType] = React.useState("todos");
  const [search, setSearch] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!supabase) return;
      const { data } = await supabase
        .from("stock_movements")
        .select("id, product_id, product_name, movement_type, quantity, cost_ref, notes, created_by, created_at")
        .order("created_at", { ascending: false })
        .limit(200);
      if (!cancelled) {
        setMovements(data || []);
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const types = React.useMemo(() => {
    const s = new Set(movements.map((m) => m.movement_type));
    return ["todos", ...Array.from(s)];
  }, [movements]);

  const filtered = movements.filter((m) => {
    if (filterType !== "todos" && m.movement_type !== filterType) return false;
    if (search && !(m.product_name || "").toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const fmtDateTime = (iso) => {
    const d = new Date(iso);
    return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar producto..."
            className="w-full border border-stone-300 rounded-lg pl-9 pr-3 py-2 text-sm focus:border-brand focus:outline-none"
          />
        </div>
        <div className="flex gap-1 flex-wrap">
          {types.map((t) => {
            const meta = MOVEMENT_TYPE_META[t];
            return (
              <button
                key={t}
                onClick={() => setFilterType(t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border ${
                  filterType === t
                    ? "bg-brand text-white border-brand"
                    : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
                }`}
              >
                {t === "todos" ? "Todos" : meta?.label || t}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-stone-400 animate-pulse text-center py-8">Cargando historial...</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-stone-400 text-center py-8">Sin movimientos para este filtro.</p>
      ) : (
        <div className="bg-white rounded-2xl border border-stone-100 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[600px]">
              <thead>
                <tr className="bg-stone-50 text-stone-500 text-xs uppercase tracking-wider">
                  <th className="text-left px-3 py-2 font-medium">Fecha</th>
                  <th className="text-left px-3 py-2 font-medium">Producto</th>
                  <th className="text-left px-3 py-2 font-medium">Tipo</th>
                  <th className="text-right px-3 py-2 font-medium">Cantidad</th>
                  <th className="text-left px-3 py-2 font-medium">Usuario</th>
                  <th className="text-left px-3 py-2 font-medium hidden md:table-cell">Notas</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => {
                  const meta = MOVEMENT_TYPE_META[m.movement_type] || { label: m.movement_type, color: "bg-stone-100 text-stone-700", sign: "" };
                  const qty = Number(m.quantity || 0);
                  const qtyDisplay = qty > 0 ? `+${qty}` : `${qty}`;
                  return (
                    <tr key={m.id} className="border-t border-stone-100">
                      <td className="px-3 py-2 text-stone-600 text-xs whitespace-nowrap">{fmtDateTime(m.created_at)}</td>
                      <td className="px-3 py-2 font-medium text-stone-800">{m.product_name || "?"}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider ${meta.color}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className={`px-3 py-2 text-right font-bold ${qty < 0 ? "text-red-600" : qty > 0 ? "text-green-600" : "text-stone-500"}`}>
                        {qtyDisplay}
                      </td>
                      <td className="px-3 py-2 text-xs text-stone-500">{m.created_by || "—"}</td>
                      <td className="px-3 py-2 text-xs text-stone-400 hidden md:table-cell truncate max-w-xs">{m.notes || ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="px-3 py-2 text-[11px] text-stone-400 text-center border-t border-stone-100">
            Mostrando {filtered.length} de {movements.length} movimientos · últimos 200
          </p>
        </div>
      )}
    </div>
  );
}

// === Celda inline-editable para tamaño/unidad (peso o volumen) de materia prima ===
// Muestra "size label" (ej "1 kg") si está set. Click → input inline para editar.
// Total del stock se muestra abajo en gris (stock_quantity × size label).
function UnitSizeCell({ product, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [size, setSize] = useState(String(product.unit_size ?? ""));
  const [label, setLabel] = useState(product.unit_label || "");
  const [saving, setSaving] = useState(false);
  const hasInfo = product.unit_size != null && product.unit_label;
  const stock = Number(product.stock_quantity || 0);
  const total = hasInfo ? Number(product.unit_size) * stock : null;

  const save = async () => {
    const sizeNum = parseFloat(size);
    const labelNorm = label.trim();
    setSaving(true);
    const { error } = await supabase
      .from("products")
      .update({
        unit_size: Number.isFinite(sizeNum) && sizeNum > 0 ? sizeNum : null,
        unit_label: labelNorm || null,
      })
      .eq("id", product.id);
    setSaving(false);
    if (error) { alert("Error: " + error.message); return; }
    setEditing(false);
    await onSaved?.();
  };

  if (editing) {
    return (
      <div className="flex items-center justify-end gap-1">
        <input
          type="number" step="0.01" min="0"
          value={size}
          onChange={(e) => setSize(e.target.value)}
          placeholder="1.0"
          className="w-16 border border-stone-300 rounded-lg px-1.5 py-1 text-xs text-right"
          autoFocus
        />
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="kg / l / g"
          maxLength={6}
          className="w-14 border border-stone-300 rounded-lg px-1.5 py-1 text-xs"
        />
        <button onClick={save} disabled={saving}
          className="text-[10px] text-brand hover:underline disabled:opacity-50">
          {saving ? "..." : "OK"}
        </button>
        <button onClick={() => { setEditing(false); setSize(String(product.unit_size ?? "")); setLabel(product.unit_label || ""); }}
          className="text-[10px] text-stone-400 hover:text-stone-600">✕</button>
      </div>
    );
  }
  return (
    <button onClick={() => setEditing(true)} className="text-right hover:bg-stone-50 rounded px-1 py-0.5 w-full">
      {hasInfo ? (
        <>
          <div className="text-xs font-medium text-stone-700">{Number(product.unit_size)} {product.unit_label}</div>
          {stock > 0 && (
            <div className="text-[10px] text-stone-400">Σ {total} {product.unit_label}</div>
          )}
        </>
      ) : (
        <span className="text-[11px] text-stone-300 italic">— set</span>
      )}
    </button>
  );
}
