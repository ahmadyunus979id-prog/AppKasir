import * as XLSX from 'xlsx';
import type { Customer, Product, Supplier, Transaction } from '../types/pos';
import { formatDateTime } from './formatters';

export type SheetEntity = 'PRODUCTS' | 'CUSTOMERS' | 'SUPPLIERS';
export type SheetFormat = 'xlsx' | 'csv';

export interface SheetTemplateSpec {
  entity: SheetEntity;
  label: string;
  sheetName: string;
  filenameBase: string;
  columns: string[];
  requiredColumns: string[];
  sampleRow: Record<string, string | number>;
}

export const SHEET_TEMPLATES: Record<SheetEntity, SheetTemplateSpec> = {
  PRODUCTS: {
    entity: 'PRODUCTS',
    label: 'Produk / Item',
    sheetName: 'Produk',
    filenameBase: 'template_produk_ayspos',
    columns: [
      'nama',
      'sku',
      'barcode',
      'kategori',
      'merek',
      'harga_beli',
      'harga_jual',
      'satuan',
      'stok',
      'stok_minimal',
    ],
    requiredColumns: ['nama', 'harga_jual'],
    sampleRow: {
      nama: 'Kopi Susu Botol 250ml',
      sku: 'SKU-KOPI-01',
      barcode: '8991009990012',
      kategori: 'Minuman',
      merek: 'House Blend',
      harga_beli: 12000,
      harga_jual: 22000,
      satuan: 'botol',
      stok: 30,
      stok_minimal: 5,
    },
  },
  CUSTOMERS: {
    entity: 'CUSTOMERS',
    label: 'Pelanggan & Poin',
    sheetName: 'Pelanggan',
    filenameBase: 'template_pelanggan_ayspos',
    columns: ['nama', 'whatsapp', 'alamat', 'poin', 'piutang'],
    requiredColumns: ['nama'],
    sampleRow: {
      nama: 'Budi Santoso',
      whatsapp: '6281234567899',
      alamat: 'Jl. Merdeka No. 10, Jakarta',
      poin: 15,
      piutang: 0,
    },
  },
  SUPPLIERS: {
    entity: 'SUPPLIERS',
    label: 'Supplier',
    sheetName: 'Supplier',
    filenameBase: 'template_supplier_ayspos',
    columns: ['nama', 'telepon', 'alamat', 'catatan'],
    requiredColumns: ['nama'],
    sampleRow: {
      nama: 'PT Sumber Makmur Jaya',
      telepon: '021-5558899',
      alamat: 'Kawasan Industri Jababeka',
      catatan: 'Pengiriman setiap Selasa & Jumat',
    },
  },
};

function normalizeHeaderKey(key: string): string {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizeRowKeys(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.entries(row).forEach(([k, v]) => {
    const nk = normalizeHeaderKey(k);
    if (nk) out[nk] = v;
  });
  return out;
}

function pickField(normRow: Record<string, unknown>, aliases: string[]): string {
  for (const alias of aliases) {
    const val = normRow[alias];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function parseNumericField(raw: string, fallback = 0): number {
  if (!raw) return fallback;
  // Strip currency prefix & thousand separators safely
  const cleaned = raw
    .replace(/rp/gi, '')
    .replace(/\s+/g, '')
    .replace(/\.(?=\d{3}(?:\D|$))/g, '')
    .replace(/,(?=\d{3}(?:\D|$))/g, '')
    .replace(/,/g, '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : fallback;
}

export function buildWorkbookFromRows(
  rows: Array<Record<string, string | number>>,
  sheetName: string,
  headers?: string[]
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows, headers ? { header: headers } : undefined);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  return wb;
}

function triggerWorkbookDownload(wb: XLSX.WorkBook, filename: string, format: SheetFormat): void {
  const fullName = `${filename}.${format}`;
  if (format === 'csv') {
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const csv = XLSX.utils.sheet_to_csv(firstSheet);
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fullName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  XLSX.writeFile(wb, fullName, { bookType: 'xlsx' });
}

export function downloadSheetTemplate(entity: SheetEntity, format: SheetFormat = 'xlsx'): void {
  const spec = SHEET_TEMPLATES[entity];
  const wb = buildWorkbookFromRows([spec.sampleRow], spec.sheetName, spec.columns);
  triggerWorkbookDownload(wb, spec.filenameBase, format);
}

export function exportProductsSheet(products: Product[], format: SheetFormat = 'xlsx'): void {
  const spec = SHEET_TEMPLATES.PRODUCTS;
  const rows =
    products.length > 0
      ? products.map((p) => ({
          nama: p.name,
          sku: p.sku,
          barcode: p.barcode,
          kategori: p.category,
          merek: p.brand,
          harga_beli: p.costPrice,
          harga_jual: p.sellPrice,
          satuan: p.baseUnit,
          stok: p.stock,
          stok_minimal: p.minStock,
        }))
      : [spec.sampleRow];
  const dateTag = new Date().toISOString().slice(0, 10);
  const wb = buildWorkbookFromRows(rows, 'Produk', spec.columns);
  triggerWorkbookDownload(wb, `export_produk_${dateTag}`, format);
}

export function exportCustomersSheet(customers: Customer[], format: SheetFormat = 'xlsx'): void {
  const spec = SHEET_TEMPLATES.CUSTOMERS;
  const rows =
    customers.length > 0
      ? customers.map((c) => ({
          nama: c.name,
          whatsapp: c.whatsapp,
          alamat: c.address,
          poin: c.points,
          piutang: c.receivableBalance,
        }))
      : [spec.sampleRow];
  const dateTag = new Date().toISOString().slice(0, 10);
  const wb = buildWorkbookFromRows(rows, 'Pelanggan', spec.columns);
  triggerWorkbookDownload(wb, `export_pelanggan_${dateTag}`, format);
}

export function exportSuppliersSheet(suppliers: Supplier[], format: SheetFormat = 'xlsx'): void {
  const spec = SHEET_TEMPLATES.SUPPLIERS;
  const rows =
    suppliers.length > 0
      ? suppliers.map((s) => ({
          nama: s.name,
          telepon: s.phone,
          alamat: s.address,
          catatan: s.notes,
        }))
      : [spec.sampleRow];
  const dateTag = new Date().toISOString().slice(0, 10);
  const wb = buildWorkbookFromRows(rows, 'Supplier', spec.columns);
  triggerWorkbookDownload(wb, `export_supplier_${dateTag}`, format);
}

export function exportTransactionsSheet(
  transactions: Transaction[],
  format: SheetFormat = 'xlsx'
): void {
  const columns = [
    'no_nota',
    'waktu',
    'outlet',
    'kasir',
    'pelanggan',
    'metode',
    'status',
    'subtotal',
    'diskon',
    'ppn',
    'total',
    'hpp',
  ];
  const rows = transactions.map((t) => ({
    no_nota: t.invoiceNumber,
    waktu: formatDateTime(t.createdAt),
    outlet: t.outletName,
    kasir: t.cashierName,
    pelanggan: t.customerName,
    metode: t.paymentMethod,
    status: t.status,
    subtotal: t.subtotal,
    diskon: t.discountAmount,
    ppn: t.taxAmount,
    total: t.totalAmount,
    hpp: t.totalCost,
  }));
  const dateTag = new Date().toISOString().slice(0, 10);
  const wb = buildWorkbookFromRows(
    rows.length > 0 ? rows : [{ no_nota: '-', waktu: '-', outlet: '-', kasir: '-', pelanggan: '-', metode: '-', status: '-', subtotal: 0, diskon: 0, ppn: 0, total: 0, hpp: 0 }],
    'Transaksi',
    columns
  );
  triggerWorkbookDownload(wb, `laporan_transaksi_${dateTag}`, format);
}

export function exportStockValuationSheet(
  products: Product[],
  format: SheetFormat = 'xlsx'
): void {
  const columns = [
    'nama',
    'sku',
    'kategori',
    'merek',
    'satuan',
    'stok',
    'stok_minimal',
    'harga_beli',
    'nilai_persediaan',
    'status_stok',
  ];
  const rows = products.map((p) => ({
    nama: p.name,
    sku: p.sku,
    kategori: p.category,
    merek: p.brand,
    satuan: p.baseUnit,
    stok: p.stock,
    stok_minimal: p.minStock,
    harga_beli: p.costPrice,
    nilai_persediaan: Math.round(p.stock * p.costPrice),
    status_stok: p.stock <= p.minStock ? 'Menipis' : 'Aman',
  }));
  const dateTag = new Date().toISOString().slice(0, 10);
  const wb = buildWorkbookFromRows(rows, 'Valuasi Stok', columns);
  triggerWorkbookDownload(wb, `laporan_stok_${dateTag}`, format);
}

export async function readSheetFileToRows(file: File): Promise<Record<string, unknown>[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
}

export type ParsedProductInput = Omit<Product, 'id' | 'lastSoldAt' | 'createdAt'>;
export type ParsedCustomerInput = Omit<Customer, 'id' | 'totalSpent'>;
export type ParsedSupplierInput = Omit<Supplier, 'id'>;

export interface SheetParseResult<T> {
  items: T[];
  skipped: number;
  errors: string[];
}

export function parseProductsSheetRows(
  rows: Array<Record<string, unknown>>,
  defaultOutletId = 'out-1'
): SheetParseResult<ParsedProductInput> {
  const items: ParsedProductInput[] = [];
  const errors: string[] = [];
  let skipped = 0;

  rows.forEach((rawRow, index) => {
    const rowNo = index + 2;
    const r = normalizeRowKeys(rawRow);
    const name = pickField(r, ['nama', 'nama_produk', 'name', 'produk', 'item']);
    if (!name) {
      skipped += 1;
      errors.push(`Baris ${rowNo}: kolom 'nama' kosong`);
      return;
    }

    const sellPriceRaw = pickField(r, ['harga_jual', 'sell_price', 'harga', 'price']);
    const sellPrice = parseNumericField(sellPriceRaw, -1);
    if (sellPrice < 0) {
      skipped += 1;
      errors.push(`Baris ${rowNo} (${name}): kolom 'harga_jual' tidak valid`);
      return;
    }

    const costPrice = parseNumericField(
      pickField(r, ['harga_beli', 'cost_price', 'hpp', 'modal', 'cost']),
      0
    );
    const baseUnit = pickField(r, ['satuan', 'unit', 'base_unit']) || 'pcs';
    const sku =
      pickField(r, ['sku', 'kode', 'kode_produk']) ||
      `SKU-IMP-${String(index + 1).padStart(3, '0')}`;
    const barcode = pickField(r, ['barcode', 'ean']) || '';
    const category = pickField(r, ['kategori', 'category']) || 'Umum';
    const brand = pickField(r, ['merek', 'brand']) || 'Umum';
    const stock = parseNumericField(pickField(r, ['stok', 'stock', 'qty']), 0);
    const minStock = parseNumericField(
      pickField(r, ['stok_minimal', 'min_stock', 'stok_min', 'minimal']),
      5
    );

    items.push({
      name,
      sku,
      barcode,
      category,
      brand,
      costPrice,
      sellPrice,
      baseUnit,
      units: [{ unitName: baseUnit, multiplier: 1, sellPrice }],
      stock,
      minStock,
      outletId: defaultOutletId,
      isBom: false,
      bomItems: [],
    });
  });

  return { items, skipped, errors };
}

export function parseCustomersSheetRows(
  rows: Array<Record<string, unknown>>
): SheetParseResult<ParsedCustomerInput> {
  const items: ParsedCustomerInput[] = [];
  const errors: string[] = [];
  let skipped = 0;

  rows.forEach((rawRow, index) => {
    const rowNo = index + 2;
    const r = normalizeRowKeys(rawRow);
    const name = pickField(r, ['nama', 'nama_pelanggan', 'name', 'pelanggan']);
    if (!name) {
      skipped += 1;
      errors.push(`Baris ${rowNo}: kolom 'nama' kosong`);
      return;
    }
    const whatsapp = pickField(r, ['whatsapp', 'wa', 'telepon', 'no_hp', 'hp', 'phone']);
    const address = pickField(r, ['alamat', 'address']) || '-';
    const points = parseNumericField(pickField(r, ['poin', 'points']), 0);
    const receivableBalance = parseNumericField(
      pickField(r, ['piutang', 'hutang', 'receivable']),
      0
    );

    items.push({
      name,
      whatsapp,
      address,
      points,
      receivableBalance,
    });
  });

  return { items, skipped, errors };
}

export function parseSuppliersSheetRows(
  rows: Array<Record<string, unknown>>
): SheetParseResult<ParsedSupplierInput> {
  const items: ParsedSupplierInput[] = [];
  const errors: string[] = [];
  let skipped = 0;

  rows.forEach((rawRow, index) => {
    const rowNo = index + 2;
    const r = normalizeRowKeys(rawRow);
    const name = pickField(r, ['nama', 'nama_supplier', 'name', 'supplier']);
    if (!name) {
      skipped += 1;
      errors.push(`Baris ${rowNo}: kolom 'nama' kosong`);
      return;
    }
    const phone = pickField(r, ['telepon', 'phone', 'hp', 'no_telp', 'whatsapp']) || '-';
    const address = pickField(r, ['alamat', 'address']) || '-';
    const notes = pickField(r, ['catatan', 'notes', 'keterangan']) || '';

    items.push({
      name,
      phone,
      address,
      notes,
    });
  });

  return { items, skipped, errors };
}
