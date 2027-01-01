"use client";
// ============================================================================
// Sync worker — sube la cola de ventas offline cuando hay internet
// ============================================================================
// Una venta a la vez, en orden cronológico. Cada paso se puede repetir sin
// duplicar: la venta usa el local_id como id, los pagos traen id fijo y los
// movimientos de stock usan un id derivado de la venta.
// ============================================================================

import { supabase } from "@/lib/supabase";
import { convertUnit } from "@/lib/unitConversion";
import {
  getPendingSales, markSyncing, markSynced, markFailed, markStockDone,
} from "@/lib/offlineQueue";

const DUPLICATE = "23505";

let inFlight = null; // corrida en curso en esta pestaña

// Cortes de red y sesión vencida: se reintenta luego sin gastar intentos.
const isTemporaryError = (err) =>
  (typeof navigator !== "undefined" && !navigator.onLine) ||
  /^PGRST30/.test(err?.code || "") ||
  (!err?.code && /fetch|network|load failed|timeout|abort|gateway|unavailable/i.test(err?.message || ""));

// Retorna { succeeded, failed, warnings: [nombres sin stock suficiente] }.
// includeExhausted: reintenta también las ventas marcadas "con error".
export function runSync({ includeExhausted = false } = {}) {
  if (inFlight) return inFlight;
  const work = () => processQueue(includeExhausted);
  const empty = { skipped: true, succeeded: 0, failed: 0, warnings: [] };
  // El lock evita que dos pestañas suban la misma venta a la vez.
  const run = typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("cantina-sync", { ifAvailable: true }, (lock) => (lock ? work() : empty))
    : work();
  inFlight = Promise.resolve(run)
    .catch((err) => {
      console.error("[sync] cola no disponible:", err);
      return empty;
    })
    .finally(() => { inFlight = null; });
  return inFlight;
}

async function processQueue(includeExhausted) {
  let succeeded = 0, failed = 0;
  const warnings = new Set();
  for (const { local_id } of await getPendingSales({ includeExhausted })) {
    const record = await markSyncing(local_id);
    if (!record) continue;
    try {
      const result = await syncOneSale(record);
      await markSynced(local_id, result.sale_id, result.sale_number);
      result.warnings.forEach((w) => warnings.add(w));
      succeeded++;
    } catch (err) {
      const temporary = isTemporaryError(err);
      await markFailed(local_id, err?.message || String(err), !temporary);
      failed++;
      if (temporary) break; // las demás fallarían igual
    }
  }
  return { succeeded, failed, warnings: [...warnings] };
}

async function syncOneSale(record) {
  const d = record.data;
  const voided = record.voided || null;

  // 1. Venta. created_at = hora real de la venta, no la de subida.
  const { data: inserted, error: saleErr } = await supabase
    .from("cantina_sales")
    .insert({
      id: d.local_id,
      sale_date: d.sale_date,
      created_at: record.created_at,
      items: d.items,
      total_ref: d.total_ref,
      ...(d.subtotal_ref != null && {
        subtotal_ref: d.subtotal_ref,
        discount_amount_ref: d.discount_amount_ref || 0,
        cantina_discount_id: d.cantina_discount_id || null,
      }),
      total_bs: d.total_bs,
      payment_method: d.payment_method,
      reference: d.reference,
      payment_status: d.payment_status,
      client_id: d.client_id,
      client_name: d.client_name,
      exchange_rate_bs: d.exchange_rate_bs,
      notes: d.notes,
      created_by: d.created_by,
      shift_id: d.shift_id || null,
      has_factura: d.has_factura || false,
      iva_amount_ref: d.iva_amount_ref || 0,
      igtf_amount_ref: d.igtf_amount_ref || 0,
      ...(voided && { voided_at: voided.at, voided_reason: voided.reason }),
    })
    .select("id, sale_number, voided_at")
    .single();
  if (saleErr && saleErr.code !== DUPLICATE) throw saleErr;

  let sale = inserted;
  if (!sale) {
    // Ya había subido en un intento anterior
    const { data, error } = await supabase
      .from("cantina_sales")
      .select("id, sale_number, voided_at")
      .eq("id", d.local_id)
      .single();
    if (error) throw error;
    sale = data;
  }
  const result = { sale_id: sale.id, sale_number: sale.sale_number, warnings: [] };

  // Anulada: queda el registro, sin pagos ni stock
  if (sale.voided_at) return result;

  // 2. Pagos
  let paymentsExisted = false;
  if (d.payments_rows?.length > 0) {
    const rows = d.payments_rows.map((p) => ({ ...p, sale_id: sale.id }));
    const { error: payErr } = await supabase.from("cantina_sale_payments").insert(rows);
    if (payErr && payErr.code !== DUPLICATE) throw payErr;
    paymentsExisted = !!payErr;
  }

  // 3. Stock. Las ventas guardadas por la versión anterior que ya tenían pagos
  // pudieron haber descontado stock sin dejar rastro: no repetirlo.
  if (!d.v && paymentsExisted) return result;
  result.warnings = await applyStock(record, sale.id);
  return result;
}

async function applyStock(record, saleId) {
  const d = record.data;
  const warnings = [];
  for (const m of await buildMovements(d, saleId)) {
    const { error: movErr } = await supabase.from("stock_movements").insert(m);
    if (movErr && movErr.code !== DUPLICATE) throw movErr;
    if (record.stock_done?.[m.id]) continue;

    const { error: decErr } = await supabase.rpc("decrement_product_stock", {
      p_id: m.product_id,
      p_qty: Math.abs(m.quantity),
    });
    if (decErr) {
      if (!decErr.message?.includes("Stock insuficiente")) throw decErr;
      // La venta ya ocurrió: no se bloquea, se avisa para revisar inventario.
      console.warn("[sync] stock insuficiente:", m.product_name);
      warnings.push(m.product_name);
    }
    await markStockDone(record.local_id, m.id);
  }
  return warnings;
}

// Mismos movimientos que la venta online: "sale" para productos simples,
// "recipe_consumption" (agregado por ingrediente) para los que tienen receta.
async function buildMovements(d, saleId) {
  const items = d.items || [];
  const ids = [...new Set(items.map((i) => i.product_id))];
  const { data: prods, error: pErr } = await supabase
    .from("products").select("id, has_recipe").in("id", ids);
  if (pErr) throw pErr;
  const known = new Map((prods || []).map((p) => [p.id, p]));
  const recipeIds = (prods || []).filter((p) => p.has_recipe).map((p) => p.id);

  let recipes = [];
  const ingredients = {};
  if (recipeIds.length > 0) {
    const { data, error } = await supabase
      .from("product_recipes")
      .select("product_id, ingredient_id, quantity, unit")
      .in("product_id", recipeIds);
    if (error) throw error;
    recipes = (data || []).filter((r) => r.ingredient_id);
    const ingIds = [...new Set(recipes.map((r) => r.ingredient_id))];
    if (ingIds.length > 0) {
      const { data: ings, error: iErr } = await supabase
        .from("products")
        .select("id, name, cost_ref, unit_label, weight_per_unit, weight_unit")
        .in("id", ingIds);
      if (iErr) throw iErr;
      (ings || []).forEach((i) => { ingredients[i.id] = i; });
    }
  }

  const acc = new Map(); // `${tipo}:${producto}` → movimiento
  const add = (type, productId, name, qty, cost, notes) => {
    if (!(qty > 0)) return;
    const key = `${type}:${productId}`;
    const prev = acc.get(key);
    if (prev) { prev.quantity -= qty; return; }
    acc.set(key, {
      id: `sm_${saleId}_${type}_${productId}`,
      product_id: productId,
      product_name: name,
      movement_type: type,
      quantity: -qty,
      reference_id: saleId,
      cost_ref: Number(cost || 0),
      notes,
      created_by: d.created_by || "Cantina",
    });
  };

  for (const it of items) {
    const prod = known.get(it.product_id);
    if (!prod) continue; // producto borrado de la base
    if (!prod.has_recipe) {
      add("sale", it.product_id, it.name, Number(it.qty), it.cost_ref, "Venta cantina (subida desde la cola)");
      continue;
    }
    for (const r of recipes.filter((x) => x.product_id === it.product_id)) {
      const ing = ingredients[r.ingredient_id];
      if (!ing) continue;
      const total = Number(r.quantity) * Number(it.qty);
      let needed;
      if (ing.weight_per_unit && r.unit === ing.weight_unit) {
        needed = total / Number(ing.weight_per_unit);
      } else {
        const conv = convertUnit(total, r.unit, ing.unit_label);
        needed = conv.ok ? conv.value : total;
      }
      add("recipe_consumption", ing.id, ing.name, needed, ing.cost_ref, `Consumo receta · ${it.name} (subida desde la cola)`);
    }
  }
  return [...acc.values()];
}
