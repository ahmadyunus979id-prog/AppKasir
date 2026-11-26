import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';

interface PublicReceiptItemTuple {
  0: string;
  1: string;
  2: number;
  3: number;
  4: number;
  5: number;
}

interface StoredPublicReceipt {
  storeSlug: string;
  invoiceNumber: string;
  updatedAt: number;
  sn: string;
  sa: string;
  sp: string;
  ft: string;
  inv: string;
  dt: number;
  out: string;
  ks: string;
  plg: string;
  sub: number;
  dsc: number;
  txp: number;
  txa: number;
  tot: number;
  pm: 'TUNAI' | 'QRIS' | 'TRANSFER' | 'PIUTANG';
  pd: number;
  ch: number;
  st: 'COMPLETED' | 'VOID' | 'RETURNED';
  vr?: string;
  it: PublicReceiptItemTuple[];
}

const VALID_PAYMENT_METHODS = ['TUNAI', 'QRIS', 'TRANSFER', 'PIUTANG'] as const;
const VALID_TX_STATUSES = ['COMPLETED', 'VOID', 'RETURNED'] as const;
const VALID_TTS_VOICES = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const;
type ValidTtsVoice = (typeof VALID_TTS_VOICES)[number];

let cachedGenAiClient: GoogleGenAI | null = null;
let cachedGenAiKey = '';

function getGeminiTtsClient(): GoogleGenAI | null {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') return null;
  if (!cachedGenAiClient || cachedGenAiKey !== key) {
    cachedGenAiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedGenAiKey = key;
  }
  return cachedGenAiClient;
}

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const RECEIPTS_FILE = path.resolve(DATA_DIR, 'receipts.json');
const STOREFRONT_FILE = path.resolve(DATA_DIR, 'storefront.json');
const ONLINE_ORDERS_FILE = path.resolve(DATA_DIR, 'online_orders.json');
const DIST_DIR = path.resolve(process.cwd(), 'dist');

if (
  !RECEIPTS_FILE.startsWith(DATA_DIR + path.sep) ||
  !STOREFRONT_FILE.startsWith(DATA_DIR + path.sep) ||
  !ONLINE_ORDERS_FILE.startsWith(DATA_DIR + path.sep)
) {
  throw new Error('Invalid storage path configuration');
}

function toStoreSlug(input: string): string {
  const cleaned = String(input || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'Toko';
}

function toSafeInvoiceKey(input: string): string {
  return String(input || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function makeReceiptKey(storeSlug: string, invoiceNumber: string): string {
  return `${toStoreSlug(storeSlug).toLowerCase()}::${toSafeInvoiceKey(invoiceNumber).toLowerCase()}`;
}

function safeFinite(val: unknown, fallback = 0): number {
  const num = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function loadReceiptsFromDisk(): Map<string, StoredPublicReceipt> {
  const map = new Map<string, StoredPublicReceipt>();
  try {
    if (!fs.existsSync(RECEIPTS_FILE)) return map;
    const raw = fs.readFileSync(RECEIPTS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as StoredPublicReceipt).storeSlug === 'string' &&
        typeof (entry as StoredPublicReceipt).invoiceNumber === 'string'
      ) {
        const rec = entry as StoredPublicReceipt;
        map.set(makeReceiptKey(rec.storeSlug, rec.invoiceNumber), rec);
      }
    }
  } catch {
    // start with empty store if unreadable
  }
  return map;
}

const receiptStore = loadReceiptsFromDisk();
let writePending = false;

function persistReceiptsToDisk(): void {
  if (writePending) return;
  writePending = true;
  setImmediate(() => {
    writePending = false;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmpFile = path.resolve(DATA_DIR, 'receipts.json.tmp');
      if (!tmpFile.startsWith(DATA_DIR + path.sep)) return;
      const items = Array.from(receiptStore.values()).slice(-5000);
      fs.writeFileSync(tmpFile, JSON.stringify(items), 'utf8');
      fs.renameSync(tmpFile, RECEIPTS_FILE);
    } catch {
      // ignore non-fatal disk flush errors
    }
  });
}

function validateAndSanitizeReceiptBody(body: unknown): StoredPublicReceipt | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  const sn = typeof raw.sn === 'string' ? raw.sn.trim().slice(0, 120) : '';
  const inv = typeof raw.inv === 'string' ? raw.inv.trim().slice(0, 64) : '';
  if (!sn || !inv) return null;

  const pm = raw.pm as StoredPublicReceipt['pm'];
  const st = raw.st as StoredPublicReceipt['st'];
  if (!VALID_PAYMENT_METHODS.includes(pm) || !VALID_TX_STATUSES.includes(st)) {
    return null;
  }

  if (!Array.isArray(raw.it) || raw.it.length > 500) return null;
  const items: PublicReceiptItemTuple[] = [];
  for (const row of raw.it) {
    if (!Array.isArray(row) || row.length < 6) return null;
    items.push([
      String(row[0] || '').slice(0, 140),
      String(row[1] || 'pcs').slice(0, 32),
      safeFinite(row[2], 1),
      safeFinite(row[3], 0),
      safeFinite(row[4], 0),
      safeFinite(row[5], 0),
    ]);
  }

  const storeSlug = toStoreSlug(
    typeof raw.storeSlug === 'string' && raw.storeSlug.trim() ? raw.storeSlug : sn
  );
  const invoiceNumber = toSafeInvoiceKey(inv);
  if (!invoiceNumber) return null;

  return {
    storeSlug,
    invoiceNumber,
    updatedAt: Date.now(),
    sn,
    sa: typeof raw.sa === 'string' ? raw.sa.slice(0, 240) : '',
    sp: typeof raw.sp === 'string' ? raw.sp.slice(0, 48) : '',
    ft: typeof raw.ft === 'string' ? raw.ft.slice(0, 240) : '',
    inv,
    dt: safeFinite(raw.dt, Date.now()),
    out: typeof raw.out === 'string' ? raw.out.slice(0, 100) : '',
    ks: typeof raw.ks === 'string' ? raw.ks.slice(0, 100) : '',
    plg: typeof raw.plg === 'string' ? raw.plg.slice(0, 100) : 'Pelanggan Umum',
    sub: safeFinite(raw.sub, 0),
    dsc: safeFinite(raw.dsc, 0),
    txp: safeFinite(raw.txp, 0),
    txa: safeFinite(raw.txa, 0),
    tot: safeFinite(raw.tot, 0),
    pm,
    pd: safeFinite(raw.pd, 0),
    ch: safeFinite(raw.ch, 0),
    st,
    ...(typeof raw.vr === 'string' && raw.vr.trim() ? { vr: raw.vr.trim().slice(0, 200) } : {}),
    it: items,
  };
}

const VALID_ONLINE_THEMES = [
  'EMERALD_EDITORIAL',
  'WARM_ARTISAN',
  'CHARCOAL_MINIMAL',
  'COBALT_MODERN',
] as const;

interface StoredStorefront {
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
  onlineStoreTheme: (typeof VALID_ONLINE_THEMES)[number];
  onlineStoreShowStock: boolean;
  products: Array<Record<string, unknown>>;
  updatedAt: number;
}

interface StoredOnlineOrder {
  id: string;
  orderNumber: string;
  storeSlug: string;
  customerName: string;
  customerWhatsapp: string;
  customerAddress: string;
  notes?: string;
  paymentMethod: 'TUNAI' | 'QRIS' | 'TRANSFER';
  items: Array<{
    productId: string;
    productName: string;
    sku: string;
    unitName: string;
    unitMultiplier: number;
    quantity: number;
    unitPrice: number;
    subtotal: number;
  }>;
  totalAmount: number;
  status: 'NEW' | 'PROCESSED' | 'CANCELLED';
  createdAt: number;
  processedAt?: number;
  posInvoiceNumber?: string;
}

function sanitizeOnlineSlug(raw: unknown): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'toko-ayspos';
}

function loadStorefrontsFromDisk(): Map<string, StoredStorefront> {
  const map = new Map<string, StoredStorefront>();
  try {
    if (!fs.existsSync(STOREFRONT_FILE)) return map;
    const raw = fs.readFileSync(STOREFRONT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (item && typeof item === 'object' && typeof (item as StoredStorefront).storeSlug === 'string') {
        const sf = item as StoredStorefront;
        map.set(sanitizeOnlineSlug(sf.storeSlug), sf);
      }
    }
  } catch {
    // ignore unreadable disk cache
  }
  return map;
}

function loadOnlineOrdersFromDisk(): StoredOnlineOrder[] {
  try {
    if (!fs.existsSync(ONLINE_ORDERS_FILE)) return [];
    const raw = fs.readFileSync(ONLINE_ORDERS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredOnlineOrder[]) : [];
  } catch {
    return [];
  }
}

function createDefaultServerStorefront(slug: string): StoredStorefront {
  const safeSlug = sanitizeOnlineSlug(slug || 'toko-ayspos');
  const now = Date.now();
  return {
    storeSlug: safeSlug,
    onlineStoreEnabled: true,
    storeName: 'Toko AysPOS',
    storeAddress: 'Jl. Kemang Raya No. 18, Jakarta Selatan',
    storePhone: '021-7192834',
    onlineStoreWhatsapp: '6281234567890',
    onlineStoreTitle: 'Belanja Online di Toko AysPOS',
    onlineStoreDescription:
      'Pesan produk dari katalog resmi kami lalu ambil langsung di lokasi toko (tanpa pengantaran). Pesanan terhubung otomatis ke kasir dan WhatsApp toko.',
    onlineStoreTheme: 'EMERALD_EDITORIAL',
    onlineStoreShowStock: true,
    products: [
      {
        id: 'prod-1',
        name: 'Kopi Susu Gula Aren 250ml',
        sku: 'SKU-KSA-250',
        barcode: '8991001100011',
        category: 'Minuman',
        brand: 'House Blend',
        costPrice: 0,
        sellPrice: 22000,
        baseUnit: 'botol',
        units: [
          { unitName: 'botol', multiplier: 1, sellPrice: 22000 },
          { unitName: 'pack (6)', multiplier: 6, sellPrice: 120000 },
        ],
        stock: 48,
        minStock: 10,
        outletId: 'out-1',
        isBom: false,
        bomItems: [],
        createdAt: now,
      },
      {
        id: 'prod-2',
        name: 'Croissant Butter Klasik',
        sku: 'SKU-CRS-001',
        barcode: '8991001100028',
        category: 'Pastry & Roti',
        brand: 'Bakehouse',
        costPrice: 0,
        sellPrice: 24000,
        baseUnit: 'pcs',
        units: [{ unitName: 'pcs', multiplier: 1, sellPrice: 24000 }],
        stock: 28,
        minStock: 8,
        outletId: 'out-1',
        isBom: false,
        bomItems: [],
        createdAt: now,
      },
      {
        id: 'prod-3',
        name: 'Matcha Latte Uji Bottle',
        sku: 'SKU-MTC-250',
        barcode: '8991001100035',
        category: 'Minuman',
        brand: 'Kyoto Leaf',
        costPrice: 0,
        sellPrice: 28000,
        baseUnit: 'botol',
        units: [{ unitName: 'botol', multiplier: 1, sellPrice: 28000 }],
        stock: 22,
        minStock: 6,
        outletId: 'out-1',
        isBom: false,
        bomItems: [],
        createdAt: now,
      },
      {
        id: 'prod-4',
        name: 'Biji Kopi Arabika Gayo 200gr',
        sku: 'SKU-BKA-200',
        barcode: '8991001100042',
        category: 'Biji Kopi',
        brand: 'Roastery',
        costPrice: 0,
        sellPrice: 89000,
        baseUnit: 'pouch',
        units: [{ unitName: 'pouch', multiplier: 1, sellPrice: 89000 }],
        stock: 16,
        minStock: 5,
        outletId: 'out-1',
        isBom: false,
        bomItems: [],
        createdAt: now,
      },
      {
        id: 'prod-5',
        name: 'Air Mineral Artisan 600ml',
        sku: 'SKU-AIR-600',
        barcode: '8991001100059',
        category: 'Minuman',
        brand: 'Pure Spring',
        costPrice: 0,
        sellPrice: 7000,
        baseUnit: 'botol',
        units: [
          { unitName: 'botol', multiplier: 1, sellPrice: 7000 },
          { unitName: 'dus (24)', multiplier: 24, sellPrice: 144000 },
        ],
        stock: 96,
        minStock: 20,
        outletId: 'out-1',
        isBom: false,
        bomItems: [],
        createdAt: now,
      },
    ],
    updatedAt: now,
  };
}

const storefrontStore = loadStorefrontsFromDisk();
let onlineOrdersStore: StoredOnlineOrder[] = loadOnlineOrdersFromDisk();
let storefrontWritePending = false;
let ordersWritePending = false;

function persistStorefrontsToDisk(): void {
  if (storefrontWritePending) return;
  storefrontWritePending = true;
  setImmediate(() => {
    storefrontWritePending = false;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmpFile = path.resolve(DATA_DIR, 'storefront.json.tmp');
      if (!tmpFile.startsWith(DATA_DIR + path.sep)) return;
      fs.writeFileSync(tmpFile, JSON.stringify(Array.from(storefrontStore.values()).slice(-20)), 'utf8');
      fs.renameSync(tmpFile, STOREFRONT_FILE);
    } catch {
      // ignore disk errors
    }
  });
}

function persistOnlineOrdersToDisk(): void {
  if (ordersWritePending) return;
  ordersWritePending = true;
  setImmediate(() => {
    ordersWritePending = false;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmpFile = path.resolve(DATA_DIR, 'online_orders.json.tmp');
      if (!tmpFile.startsWith(DATA_DIR + path.sep)) return;
      fs.writeFileSync(tmpFile, JSON.stringify(onlineOrdersStore.slice(0, 500)), 'utf8');
      fs.renameSync(tmpFile, ONLINE_ORDERS_FILE);
    } catch {
      // ignore disk errors
    }
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/tts', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    if (!rawText) {
      res.status(400).json({ ok: false, error: 'Teks suara wajib diisi' });
      return;
    }
    const text = rawText.slice(0, 450);
    const requestedVoice = typeof body.voiceName === 'string' ? body.voiceName : 'Kore';
    const voiceName: ValidTtsVoice = VALID_TTS_VOICES.includes(requestedVoice as ValidTtsVoice)
      ? (requestedVoice as ValidTtsVoice)
      : 'Kore';
    const style =
      typeof body.style === 'string' && body.style.trim()
        ? body.style.trim().slice(0, 120)
        : 'Indonesian retail cashier announcement, warm, polite, crisp and clear';

    const ai = getGeminiTtsClient();
    if (!ai) {
      res.status(503).json({
        ok: false,
        error:
          'GEMINI_API_KEY belum dikonfigurasi di Secrets server. Pilih mode Suara Browser (Offline) di Pengaturan jika ingin tanpa API key.',
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text,
                speechMetadata: {
                  style,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p) => Boolean(p.inlineData?.data));
      if (!audioPart?.inlineData?.data) {
        res.status(502).json({ ok: false, error: 'Model suara AI tidak mengembalikan audio' });
        return;
      }

      res.json({
        ok: true,
        mimeType: audioPart.inlineData.mimeType || 'audio/wav',
        audioBase64: audioPart.inlineData.data,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memanggil layanan suara AI';
      res.status(500).json({ ok: false, error: msg });
    }
  });

  app.post('/api/receipts', (req: Request, res: Response) => {
    const clean = validateAndSanitizeReceiptBody(req.body);
    if (!clean) {
      res.status(400).json({ ok: false, error: 'Payload nota tidak valid' });
      return;
    }
    const key = makeReceiptKey(clean.storeSlug, clean.invoiceNumber);
    receiptStore.set(key, clean);
    persistReceiptsToDisk();
    res.status(201).json({
      ok: true,
      storeSlug: clean.storeSlug,
      invoiceNumber: clean.invoiceNumber,
      shortPath: `/${clean.storeSlug}/${clean.invoiceNumber}`,
    });
  });

  app.get('/api/receipts/:storeSlug/:invoiceNumber', (req: Request, res: Response) => {
    const rawSlug = String(req.params.storeSlug || '');
    const rawInv = String(req.params.invoiceNumber || '');
    const exactKey = makeReceiptKey(rawSlug, rawInv);
    let found = receiptStore.get(exactKey);

    if (!found) {
      const safeInvLower = toSafeInvoiceKey(rawInv).toLowerCase();
      for (const candidate of receiptStore.values()) {
        if (candidate.invoiceNumber.toLowerCase() === safeInvLower) {
          found = candidate;
          break;
        }
      }
    }

    if (!found) {
      res.status(404).json({ ok: false, error: 'Nota tidak ditemukan' });
      return;
    }

    res.json({ ok: true, receipt: found });
  });

  app.post('/api/storefront/sync', (req: Request, res: Response) => {
    const raw = (req.body || {}) as Record<string, unknown>;
    const slug = sanitizeOnlineSlug(raw.storeSlug || raw.storeName);
    const themeRaw = String(raw.onlineStoreTheme || 'EMERALD_EDITORIAL');
    const onlineStoreTheme = VALID_ONLINE_THEMES.includes(
      themeRaw as (typeof VALID_ONLINE_THEMES)[number]
    )
      ? (themeRaw as (typeof VALID_ONLINE_THEMES)[number])
      : 'EMERALD_EDITORIAL';

    const products = Array.isArray(raw.products)
      ? raw.products.slice(0, 1000).map((p) => {
          const item = (p || {}) as Record<string, unknown>;
          return {
            ...item,
            costPrice: 0,
          };
        })
      : [];

    const snapshot: StoredStorefront = {
      storeSlug: slug,
      onlineStoreEnabled: raw.onlineStoreEnabled !== false,
      storeName: typeof raw.storeName === 'string' ? raw.storeName.slice(0, 120) : 'Toko AysPOS',
      storeAddress: typeof raw.storeAddress === 'string' ? raw.storeAddress.slice(0, 240) : '',
      storePhone: typeof raw.storePhone === 'string' ? raw.storePhone.slice(0, 48) : '',
      ...(typeof raw.logoUrl === 'string' && raw.logoUrl.startsWith('data:image/')
        ? { logoUrl: raw.logoUrl.slice(0, 800_000) }
        : {}),
      ...(typeof raw.qrisImageUrl === 'string' && raw.qrisImageUrl.startsWith('data:image/')
        ? { qrisImageUrl: raw.qrisImageUrl.slice(0, 800_000) }
        : {}),
      onlineStoreWhatsapp:
        typeof raw.onlineStoreWhatsapp === 'string' ? raw.onlineStoreWhatsapp.slice(0, 32) : '',
      onlineStoreTitle:
        typeof raw.onlineStoreTitle === 'string'
          ? raw.onlineStoreTitle.slice(0, 160)
          : 'Belanja Online',
      onlineStoreDescription:
        typeof raw.onlineStoreDescription === 'string'
          ? raw.onlineStoreDescription.slice(0, 400)
          : '',
      ...(typeof raw.onlineStoreBannerUrl === 'string' &&
      raw.onlineStoreBannerUrl.startsWith('data:image/')
        ? { onlineStoreBannerUrl: raw.onlineStoreBannerUrl.slice(0, 1_500_000) }
        : {}),
      onlineStoreTheme,
      onlineStoreShowStock: raw.onlineStoreShowStock !== false,
      products,
      updatedAt: Date.now(),
    };

    if (typeof raw.previousSlug === 'string' && raw.previousSlug.trim()) {
      const prevSlug = sanitizeOnlineSlug(raw.previousSlug);
      if (prevSlug !== slug) {
        storefrontStore.delete(prevSlug);
      }
    }
    storefrontStore.set(slug, snapshot);
    persistStorefrontsToDisk();

    res.json({ ok: true, storeSlug: slug });
  });

  app.get('/api/storefront/:slug', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const slug = sanitizeOnlineSlug(req.params.slug);
    let found = storefrontStore.get(slug);
    if (!found && storefrontStore.size === 0) {
      found = createDefaultServerStorefront(slug);
    }
    if (!found) {
      res.status(404).json({ ok: false, error: 'Toko online tidak ditemukan' });
      return;
    }
    res.json({ ok: true, storefront: found });
  });

  app.post('/api/storefront/:slug/orders', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const slug = sanitizeOnlineSlug(req.params.slug);
    const storefront = storefrontStore.get(slug);
    if (storefront && !storefront.onlineStoreEnabled) {
      res.status(403).json({ ok: false, error: 'Toko online sedang dinonaktifkan oleh pemilik' });
      return;
    }

    const raw = (req.body || {}) as Record<string, unknown>;
    const customerName = typeof raw.customerName === 'string' ? raw.customerName.trim().slice(0, 100) : '';
    const customerWhatsapp =
      typeof raw.customerWhatsapp === 'string' ? raw.customerWhatsapp.trim().slice(0, 40) : '';
    const storeLocFallback = storefront?.storeAddress
      ? `Ambil di Toko (${storefront.storeAddress})`
      : 'Ambil di Lokasi Toko';
    const customerAddress =
      typeof raw.customerAddress === 'string' && raw.customerAddress.trim()
        ? raw.customerAddress.trim().slice(0, 300)
        : storeLocFallback;
    const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 240) : '';
    const payMethodRaw = String(raw.paymentMethod || 'TUNAI');
    const paymentMethod: StoredOnlineOrder['paymentMethod'] =
      payMethodRaw === 'QRIS' || payMethodRaw === 'TRANSFER' ? payMethodRaw : 'TUNAI';

    if (!customerName || !customerWhatsapp) {
      res.status(400).json({ ok: false, error: 'Nama dan nomor WhatsApp pemesan wajib diisi' });
      return;
    }

    if (!Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > 200) {
      res.status(400).json({ ok: false, error: 'Daftar produk pesanan kosong atau tidak valid' });
      return;
    }

    const items: StoredOnlineOrder['items'] = [];
    for (const row of raw.items) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const qty = Math.max(1, Math.round(safeFinite(r.quantity, 1)));
      const unitPrice = Math.max(0, Math.round(safeFinite(r.unitPrice, 0)));
      const unitMultiplier = Math.max(1, safeFinite(r.unitMultiplier, 1));
      items.push({
        productId: String(r.productId || '').slice(0, 64),
        productName: String(r.productName || 'Produk').slice(0, 140),
        sku: String(r.sku || '').slice(0, 64),
        unitName: String(r.unitName || 'pcs').slice(0, 32),
        unitMultiplier,
        quantity: qty,
        unitPrice,
        subtotal: qty * unitPrice,
      });
    }

    if (items.length === 0) {
      res.status(400).json({ ok: false, error: 'Pesanan minimal memiliki 1 produk valid' });
      return;
    }

    const totalAmount = items.reduce((s, it) => s + it.subtotal, 0);
    const now = Date.now();
    const d = new Date(now);
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
      d.getDate()
    ).padStart(2, '0')}`;
    const seq = String((onlineOrdersStore.length % 9000) + 1000);
    const order: StoredOnlineOrder = {
      id: `web-${now}-${Math.floor(Math.random() * 1000)}`,
      orderNumber: `WEB-${ymd}-${seq}`,
      storeSlug: slug,
      customerName,
      customerWhatsapp,
      customerAddress,
      ...(notes ? { notes } : {}),
      paymentMethod,
      items,
      totalAmount,
      status: 'NEW',
      createdAt: now,
    };

    onlineOrdersStore = [order, ...onlineOrdersStore].slice(0, 500);
    persistOnlineOrdersToDisk();
    res.status(201).json({ ok: true, order });
  });

  app.get('/api/storefront/:slug/orders', (req: Request, res: Response) => {
    const slug = sanitizeOnlineSlug(req.params.slug);
    const list = onlineOrdersStore.filter((o) => o.storeSlug === slug).slice(0, 100);
    res.json({ ok: true, orders: list });
  });

  app.patch('/api/storefront/:slug/orders/:orderId', (req: Request, res: Response) => {
    const slug = sanitizeOnlineSlug(req.params.slug);
    const orderId = String(req.params.orderId || '');
    const raw = (req.body || {}) as Record<string, unknown>;
    const status = raw.status === 'CANCELLED' ? 'CANCELLED' : 'PROCESSED';
    const posInvoiceNumber =
      typeof raw.posInvoiceNumber === 'string' ? raw.posInvoiceNumber.slice(0, 64) : undefined;

    let updated: StoredOnlineOrder | null = null;
    onlineOrdersStore = onlineOrdersStore.map((o) => {
      if (o.id !== orderId || o.storeSlug !== slug) return o;
      updated = {
        ...o,
        status,
        processedAt: Date.now(),
        ...(posInvoiceNumber ? { posInvoiceNumber } : {}),
      };
      return updated;
    });

    if (!updated) {
      res.status(404).json({ ok: false, error: 'Pesanan online tidak ditemukan' });
      return;
    }

    persistOnlineOrdersToDisk();
    res.json({ ok: true, order: updated });
  });

  if (process.env.NODE_ENV === 'production' && fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.use((req: Request, res: Response, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AysPOS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
