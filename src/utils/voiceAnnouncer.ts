import type { AttendanceRecord, Shift, StoreSettings, Transaction } from '../types/pos';
import { PAYMENT_LABELS } from './receiptExport';

export interface VoiceAnnounceResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

export function buildSaleAnnouncementText(tx: Transaction): string {
  const payLabel = PAYMENT_LABELS[tx.paymentMethod] || tx.paymentMethod;
  const cashier = tx.cashierName || 'Kasir';
  const buyer = tx.customerName || 'Pelanggan Umum';
  const itemCount = tx.items.reduce((sum, it) => sum + it.quantity, 0);
  const totalFormatted = tx.totalAmount.toLocaleString('id-ID');
  const paidFormatted = tx.paidAmount.toLocaleString('id-ID');

  const itemSummary = itemCount > 0 ? ` untuk ${itemCount} item` : '';
  const discountPart =
    tx.discountAmount > 0
      ? ` dengan diskon ${tx.discountAmount.toLocaleString('id-ID')} rupiah`
      : '';

  if (tx.paymentMethod === 'TUNAI') {
    const changePart =
      tx.changeAmount > 0
        ? `, kembalian ${tx.changeAmount.toLocaleString('id-ID')} rupiah`
        : ', uang pas';
    return `Transaksi berhasil oleh kasir ${cashier}, pembeli ${buyer}${itemSummary}. Total ${totalFormatted} rupiah${discountPart}. Pembayaran ${paidFormatted} rupiah via Tunai${changePart}. Terima kasih.`;
  }

  if (tx.paymentMethod === 'PIUTANG') {
    const remainingDebt = Math.max(0, tx.totalAmount - tx.paidAmount);
    const dpPart =
      tx.paidAmount > 0 ? `uang muka ${paidFormatted} rupiah, ` : '';
    return `Transaksi tempo berhasil oleh kasir ${cashier}, pembeli ${buyer}${itemSummary}. Total ${totalFormatted} rupiah${discountPart} via Piutang, ${dpPart}sisa piutang ${remainingDebt.toLocaleString('id-ID')} rupiah.`;
  }

  return `Transaksi berhasil oleh kasir ${cashier}, pembeli ${buyer}${itemSummary}. Nominal pembayaran ${totalFormatted} rupiah${discountPart} via ${payLabel}. Terima kasih.`;
}

export function buildShiftAnnouncementText(action: 'OPEN' | 'CLOSE', shift: Shift): string {
  if (action === 'OPEN') {
    return `Shift kasir dibuka oleh ${shift.userName} dengan modal awal ${shift.openingCash.toLocaleString('id-ID')} rupiah.`;
  }
  return `Shift kasir ditutup oleh ${shift.userName}. Ekspektasi kas ${shift.expectedCash.toLocaleString('id-ID')} rupiah.`;
}

export function buildDebtAnnouncementText(
  invoiceNumber: string,
  amount: number,
  settled: boolean
): string {
  if (settled) {
    return `Pembayaran piutang sebesar ${amount.toLocaleString('id-ID')} rupiah diterima. Nota ${invoiceNumber} telah lunas.`;
  }
  return `Cicilan piutang sebesar ${amount.toLocaleString('id-ID')} rupiah untuk nota ${invoiceNumber} berhasil dicatat.`;
}

export function buildAttendanceAnnouncementText(
  action: 'CLOCK_IN' | 'CLOCK_OUT' | 'LEAVE',
  userName: string,
  status: AttendanceRecord['status'],
  lateMinutes = 0
): string {
  if (action === 'CLOCK_IN') {
    if (status === 'TERLAMBAT' && lateMinutes > 0) {
      return `Absen masuk tercatat untuk ${userName}, terlambat ${lateMinutes} menit. Selamat bekerja.`;
    }
    return `Absen masuk berhasil untuk ${userName}. Selamat bekerja.`;
  }
  if (action === 'CLOCK_OUT') {
    return `Absen pulang berhasil untuk ${userName}. Terima kasih atas kerja hari ini.`;
  }
  const label =
    status === 'SAKIT' ? 'sakit' : status === 'CUTI' ? 'cuti' : 'izin';
  return `Pengajuan ${label} untuk ${userName} telah disimpan.`;
}

let audioQueue: Promise<void> = Promise.resolve();

function playAudioDataUri(dataUri: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof Audio === 'undefined') {
      resolve();
      return;
    }
    const audio = new Audio(dataUri);
    audio.onended = () => resolve();
    audio.onerror = () => reject(new Error('Gagal memutar file audio'));
    audio.play().catch((err) => reject(err instanceof Error ? err : new Error(String(err))));
  });
}

function speakWithBrowserSpeech(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'id-ID';
      utter.rate = 1.02;
      utter.pitch = 1.0;
      const voices = window.speechSynthesis.getVoices();
      const idVoice = voices.find((v) => v.lang.toLowerCase().startsWith('id'));
      if (idVoice) utter.voice = idVoice;
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    } catch {
      resolve();
    }
  });
}

export function announcePosVoice(
  text: string,
  settings: StoreSettings,
  onError?: (errMsg: string) => void
): Promise<VoiceAnnounceResult> {
  if (settings.aiVoiceEnabled === false || !text.trim()) {
    return Promise.resolve({ ok: true, skipped: true });
  }

  const provider = settings.aiVoiceProvider || 'GEMINI_AI';
  const voiceName = settings.aiVoiceName || 'Kore';

  const task = audioQueue.then(async (): Promise<VoiceAnnounceResult> => {
    if (provider === 'BROWSER') {
      await speakWithBrowserSpeech(text);
      return { ok: true };
    }

    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voiceName,
          style: 'Indonesian retail cashier announcement, warm, crisp, friendly, clear',
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        mimeType?: string;
        audioBase64?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.audioBase64) {
        const errMsg = json.error || 'Gagal menghasilkan suara AI';
        onError?.(errMsg);
        return { ok: false, error: errMsg };
      }

      const mime = json.mimeType || 'audio/wav';
      await playAudioDataUri(`data:${mime};base64,${json.audioBase64}`);
      return { ok: true };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Koneksi suara AI terputus';
      onError?.(errMsg);
      return { ok: false, error: errMsg };
    }
  });

  audioQueue = task.then(
    () => undefined,
    () => undefined
  );

  return task;
}
