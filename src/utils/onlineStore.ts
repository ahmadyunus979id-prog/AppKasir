import type {
  OnlineOrder,
  OnlineOrderItem,
  OnlineStoreTheme,
  Product,
  StoreSettings,
} from '../types/pos';
import { formatRupiah } from './formatters';
import { PAYMENT_LABELS } from './receiptExport';

export interface PublicStorefrontSnapshot {
  storeSlug: string;
  onlineStoreEnabled: boolean;
  storeName: string;
  storeAddress: string;
  storePhone: string;
  logoUrl?: string;
  qrisImageUrl?: string;
  onlineStoreWhatsapp: string;
  onlineStoreTitle: string;
  onlineStoreDescription: string;
  onlineStoreBannerUrl?: string;
  onlineStoreTheme: OnlineStoreTheme;
  onlineStoreShowStock: boolean;
  products: Product[];
  updatedAt: number;
}

export interface ParsedOnlineStoreRoute {
  slug: string;
}

export const ONLINE_STORE_THEME_OPTIONS: Array<{
  id: OnlineStoreTheme;
  label: string;
  description: string;
  swatch: string;
}> = [
  {
    id: 'EMERALD_EDITORIAL',
    label: 'Emerald Editorial',
    description: 'Latar putih bersih, aksen hijau zamrud modern & rapi',
    swatch: 'from-emerald-700 to-teal-600',
  },
  {
    id: 'WARM_ARTISAN',
    label: 'Warm Artisan',
    description: 'Nuansa kertas hangat, elegan untuk kuliner, kopi & butik',
    swatch: 'from-amber-700 to-stone-700',
  },
  {
    id: 'CHARCOAL_MINIMAL',
    label: 'Charcoal Minimal',
    description: 'Tampilan gelap premium berkarakter dengan kontras tajam',
    swatch: 'from-zinc-900 to-slate-700',
  },
  {
    id: 'COBALT_MODERN',
    label: 'Cobalt Modern',
    description: 'Gaya ritel dinamis biru kobalt yang cerah dan tegas',
    swatch: 'from-blue-700 to-indigo-600',
  },
];

export function sanitizeStoreSlug(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'toko-ayspos';
}

export function normalizeWhatsappNumber(raw: string): string {
  let digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  }
  return digits;
}

export function buildOnlineStoreUrl(slug: string, origin?: string): string {
  const safeSlug = sanitizeStoreSlug(slug);
  const baseOrigin =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://ayspos.app');
  return `${baseOrigin.replace(/\/+$/, '')}/toko/${safeSlug}`;
}

export function parseOnlineStoreRouteFromLocation(
  pathname: string,
  search: string,
  hash: string
): ParsedOnlineStoreRoute | null {
  try {
    const cleanPath = (pathname || '').replace(/\/+$/, '');
    if (cleanPath.startsWith('/api/')) return null;

    const params = new URLSearchParams(search || '');
    const querySlug = params.get('toko') || params.get('store');
    if (querySlug && querySlug.trim()) {
      return { slug: sanitizeStoreSlug(querySlug) };
    }

    const pathMatch = cleanPath.match(/^\/toko\/([^/?#]+)$/i);
    if (pathMatch && pathMatch[1]) {
      return { slug: sanitizeStoreSlug(decodeURIComponent(pathMatch[1])) };
    }

    const hashClean = (hash || '').replace(/^#\/?/, '');
    const hashMatch = hashClean.match(/^toko\/([^/?#]+)$/i);
    if (hashMatch && hashMatch[1]) {
      return { slug: sanitizeStoreSlug(decodeURIComponent(hashMatch[1])) };
    }

    return null;
  } catch {
    return null;
  }
}

export function buildStorefrontSnapshotFromState(
  settings: StoreSettings,
  products: Product[]
): PublicStorefrontSnapshot {
  const slug = sanitizeStoreSlug(settings.onlineStoreSlug || settings.storeName);
  return {
    storeSlug: slug,
    onlineStoreEnabled: settings.onlineStoreEnabled !== false,
    storeName: settings.storeName,
    storeAddress: settings.storeAddress,
    storePhone: settings.storePhone,
    logoUrl: settings.logoUrl,
    qrisImageUrl: settings.qrisImageUrl,
    onlineStoreWhatsapp: normalizeWhatsappNumber(
      settings.onlineStoreWhatsapp || settings.storePhone
    ),
    onlineStoreTitle: settings.onlineStoreTitle?.trim() || `Belanja Online di ${settings.storeName}`,
    onlineStoreDescription:
      settings.onlineStoreDescription?.trim() ||
      'Pilih produk dari katalog kami, kirim pesanan ke WhatsApp kasir, lalu ambil langsung di lokasi toko (tanpa pengantaran).',
    onlineStoreBannerUrl: settings.onlineStoreBannerUrl,
    onlineStoreTheme: settings.onlineStoreTheme || 'EMERALD_EDITORIAL',
    onlineStoreShowStock: settings.onlineStoreShowStock !== false,
    products: products.map((p) => ({
      ...p,
      // Never expose internal costPrice in public catalog
      costPrice: 0,
    })),
    updatedAt: Date.now(),
  };
}

export function buildWhatsAppOrderMessage(payload: {
  storeName: string;
  orderNumber: string;
  customerName: string;
  customerWhatsapp: string;
  customerAddress: string;
  paymentMethod: 'TUNAI' | 'QRIS' | 'TRANSFER';
  items: OnlineOrderItem[];
  totalAmount: number;
  notes?: string;
}): string {
  const lines: string[] = [
    `Halo *${payload.storeName}*, saya ingin memesan dari Web Toko Online:`,
    `No. Pesanan: *${payload.orderNumber}*`,
    '',
    '*Daftar Pesanan:*',
  ];

  payload.items.forEach((it, idx) => {
    lines.push(
      `${idx + 1}. ${it.productName} (${it.quantity} ${it.unitName} x ${formatRupiah(it.unitPrice)}) = *${formatRupiah(it.subtotal)}*`
    );
  });

  lines.push('');
  lines.push(`*Total Belanja: ${formatRupiah(payload.totalAmount)}*`);
  lines.push(`Metode Bayar: ${PAYMENT_LABELS[payload.paymentMethod] || payload.paymentMethod}`);
  lines.push('Pengambilan: *Hanya Ambil di Toko / Lokasi (Tanpa Pengantaran)*');
  lines.push('');
  lines.push('*Data Pemesan:*');
  lines.push(`Nama: ${payload.customerName}`);
  lines.push(`WhatsApp: ${payload.customerWhatsapp}`);
  lines.push(`Lokasi Ambil: ${payload.customerAddress || `Ambil di Toko ${payload.storeName}`}`);
  if (payload.notes && payload.notes.trim()) {
    lines.push(`Waktu Ambil / Catatan: ${payload.notes.trim()}`);
  }
  lines.push('');
  lines.push('Mohon konfirmasi kapan pesanan siap diambil di toko. Terima kasih!');

  return lines.join('\n');
}

export function buildWhatsAppOrderLink(whatsappNumber: string, message: string): string {
  const digits = normalizeWhatsappNumber(whatsappNumber);
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export async function syncStorefrontToServer(
  snapshot: PublicStorefrontSnapshot,
  previousSlug?: string
): Promise<boolean> {
  if (typeof fetch === 'undefined') return false;
  try {
    const resp = await fetch('/api/storefront/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...snapshot,
        ...(previousSlug ? { previousSlug: sanitizeStoreSlug(previousSlug) } : {}),
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function fetchStorefrontFromServer(
  slug: string
): Promise<PublicStorefrontSnapshot | null> {
  if (typeof fetch === 'undefined') return null;
  try {
    const resp = await fetch(`/api/storefront/${encodeURIComponent(sanitizeStoreSlug(slug))}`);
    if (!resp.ok) return null;
    const json = (await resp.json()) as { ok?: boolean; storefront?: PublicStorefrontSnapshot };
    if (!json.ok || !json.storefront) return null;
    return json.storefront;
  } catch {
    return null;
  }
}

export async function submitOnlineOrderToServer(
  slug: string,
  payload: {
    customerName: string;
    customerWhatsapp: string;
    customerAddress: string;
    notes?: string;
    paymentMethod: 'TUNAI' | 'QRIS' | 'TRANSFER';
    items: OnlineOrderItem[];
  }
): Promise<{ ok: boolean; order?: OnlineOrder; error?: string }> {
  if (typeof fetch === 'undefined') {
    return { ok: false, error: 'Fetch tidak tersedia' };
  }
  try {
    const resp = await fetch(`/api/storefront/${encodeURIComponent(sanitizeStoreSlug(slug))}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      order?: OnlineOrder;
      error?: string;
    };
    if (!resp.ok || !json.ok || !json.order) {
      return { ok: false, error: json.error || 'Gagal mengirim pesanan ke POS' };
    }
    return { ok: true, order: json.order };
  } catch {
    return { ok: false, error: 'Tidak dapat terhubung ke server POS' };
  }
}

export async function fetchOnlineOrdersFromServer(slug: string): Promise<OnlineOrder[] | null> {
  if (typeof fetch === 'undefined') return null;
  try {
    const resp = await fetch(`/api/storefront/${encodeURIComponent(sanitizeStoreSlug(slug))}/orders`);
    if (!resp.ok) return null;
    const json = (await resp.json()) as { ok?: boolean; orders?: OnlineOrder[] };
    return json.ok && Array.isArray(json.orders) ? json.orders : [];
  } catch {
    return null;
  }
}

export async function updateOnlineOrderStatusOnServer(
  slug: string,
  orderId: string,
  status: 'PROCESSED' | 'CANCELLED',
  posInvoiceNumber?: string
): Promise<boolean> {
  if (typeof fetch === 'undefined') return false;
  try {
    const resp = await fetch(
      `/api/storefront/${encodeURIComponent(sanitizeStoreSlug(slug))}/orders/${encodeURIComponent(orderId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, posInvoiceNumber }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}
