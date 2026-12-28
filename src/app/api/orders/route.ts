import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { sendOrderEmails } from "@/lib/order-email";

const MAX_ITEMS = 50;
const MAX_QUANTITY = 100;

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

function fail(error: string, status: number, extra: object = {}) {
  return NextResponse.json({ error, ...extra }, { status });
}

// POST - Sipariş oluştur. Tarayıcıdan yalnızca ürün ID'si ve adet kabul edilir;
// başlık, fiyat ve toplam her zaman veritabanından hesaplanır.
export async function POST(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error("Sipariş alınamadı: SUPABASE_SERVICE_ROLE_KEY tanımlı değil");
    return fail("Sipariş şu anda alınamıyor, lütfen bizimle iletişime geçin", 503);
  }

  const body = await request.json().catch(() => null);
  const name = text(body?.name, 100);
  const email = text(body?.email, 254);
  const phone = text(body?.phone, 30);
  const address = text(body?.address, 500);
  if (!name || !phone || !address) return fail("Lütfen tüm bilgileri eksiksiz doldurun", 400);
  if (!email || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
    return fail("Geçersiz e-posta adresi", 400);
  }

  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > MAX_ITEMS) {
    return fail("Geçersiz sepet", 400);
  }
  const quantities = new Map<number, number>();
  for (const item of body.items) {
    const id = item?.id;
    const quantity = item?.quantity;
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(quantity) || quantity < 1) {
      return fail("Geçersiz sepet", 400);
    }
    const total = (quantities.get(id) ?? 0) + quantity;
    if (total > MAX_QUANTITY) return fail(`Bir üründen en fazla ${MAX_QUANTITY} adet sipariş verilebilir`, 400);
    quantities.set(id, total);
  }

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
  const ids = [...quantities.keys()];
  const { data: products, error: productError } = await supabase
    .from("products")
    .select("id, title, price, stock, image_url")
    .in("id", ids);
  if (productError) {
    console.error("Sipariş ürünleri okunamadı:", productError.message);
    return fail("Sipariş oluşturulamadı, lütfen tekrar deneyin", 500);
  }

  const items = [];
  for (const id of ids) {
    const product = products.find((p) => p.id === id);
    const price = Number(product?.price);
    if (!product || !(price > 0)) {
      return fail("Sepetinizdeki bir ürün artık satışta değil", 409, { unavailableId: id });
    }
    const quantity = quantities.get(id)!;
    if (product.stock !== null && product.stock < quantity) {
      return fail(
        product.stock > 0
          ? `"${product.title}" için stokta yalnızca ${product.stock} adet var`
          : `"${product.title}" tükendi`,
        409
      );
    }
    items.push({ id, title: product.title, price, image_url: product.image_url, quantity });
  }

  const totalPrice = Math.round(items.reduce((sum, i) => sum + i.price * i.quantity, 0) * 100) / 100;

  // Müşteri ekranda gördüğünden farklı bir tutarı onaylamış sayılmasın
  if (typeof body.expectedTotal !== "number" || Math.abs(body.expectedTotal - totalPrice) > 0.01) {
    return fail("Ürün fiyatları güncellendi. Yeni tutarı kontrol edip tekrar onaylayın", 409, {
      prices: items.map(({ id, title, price }) => ({ id, title, price })),
    });
  }

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .insert([{
      customer_name: name,
      customer_email: email,
      customer_phone: phone,
      customer_address: address,
      total_price: totalPrice,
      status: "Bekliyor",
      items,
    }])
    .select("id")
    .single();
  if (orderError) {
    console.error("Sipariş kaydedilemedi:", orderError.message);
    return fail("Sipariş oluşturulamadı, lütfen tekrar deneyin", 500);
  }

  // E-posta gönderilemese de sipariş alınmış sayılır
  try {
    await sendOrderEmails({
      orderId: order.id,
      customerName: name,
      customerEmail: email,
      customerPhone: phone,
      customerAddress: address,
      items,
      totalPrice,
    });
  } catch (err) {
    console.error("Sipariş bildirimi hatası:", err instanceof Error ? err.message : err);
  }

  return NextResponse.json({ id: order.id });
}
