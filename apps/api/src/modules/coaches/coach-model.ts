import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { RegistrationSettingsDto, ApplicationRowDto } from './coaches.dto.js';
export const json = (v: unknown) => JSON.parse(JSON.stringify(v));
export const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function phoneNumber(value: string) {
  const digits = value.replace(/[\s()+-]/g, '');
  const number = digits.length === 11 && digits[0] === '8' ? '7' + digits.slice(1) : digits;
  if (!/^\d{10,15}$/.test(number)) throw new BadRequestException('INVALID_PHONE');
  return '+' + number;
}
export function settings(value: unknown): RegistrationSettingsDto | null {
  return value && typeof value === 'object' && 'priceTenge' in value
    ? (value as RegistrationSettingsDto)
    : null;
}
export function validateSettings(s: RegistrationSettingsDto) {
  if (
    !s ||
    !['TEAM', 'ATHLETE'].includes(s.priceUnit) ||
    !Number.isSafeInteger(s.priceTenge) ||
    s.priceTenge < 1 ||
    s.priceTenge > 10000000 ||
    !s.recipient?.trim() ||
    !s.agreement?.trim()
  )
    throw new BadRequestException('REGISTRATION_SETTINGS_INVALID');
  readFileData(s.qrData, true);
  if (s.closesAt && (!Number.isFinite(Date.parse(s.closesAt)) || !s.closesAt.endsWith('Z')))
    throw new BadRequestException('REGISTRATION_DATE_INVALID');
}
export function applicationRows(value: unknown): (ApplicationRowDto & { entryId?: string })[] {
  if (!Array.isArray(value)) throw new BadRequestException('APPLICATION_ROWS_INVALID');
  return value;
}
export function readFileData(value: string, imageOnly = false) {
  const m = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
    value,
  );
  if (!m) throw new BadRequestException('DOCUMENT_INVALID');
  const mime = m[1],
    bytes = Buffer.from(m[2], 'base64');
  if (
    bytes.length > (imageOnly ? 400000 : 5000000) ||
    bytes.length < 8 ||
    bytes.toString('base64') !== m[2]
  )
    throw new BadRequestException('DOCUMENT_SIZE');
  const valid =
    mime === 'image/jpeg'
      ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : mime === 'image/png'
        ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : mime === 'image/webp'
          ? bytes.subarray(0, 4).toString() === 'RIFF' &&
            bytes.subarray(8, 12).toString() === 'WEBP'
          : !imageOnly && bytes.subarray(0, 5).toString() === '%PDF-';
  if (!valid || (imageOnly && mime === 'application/pdf'))
    throw new BadRequestException('DOCUMENT_INVALID');
  return { mime, bytes };
}
function documentKey() {
  const value = process.env.COACH_DOCUMENT_KEY;
  if (!value || !/^[a-f0-9]{64}$/i.test(value))
    throw new ServiceUnavailableException('DOCUMENT_STORAGE_NOT_CONFIGURED');
  return Buffer.from(value, 'hex');
}
export function encryptIdentity(bytes: Buffer, userId: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', documentKey(), iv);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}
export function decryptIdentity(bytes: Uint8Array, userId: string) {
  const data = Buffer.from(bytes),
    decipher = createDecipheriv('aes-256-gcm', documentKey(), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(userId));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
}
export function quotedTerms(s: RegistrationSettingsDto, rowCount: number) {
  const amountTenge = s.priceUnit === 'TEAM' ? s.priceTenge : s.priceTenge * rowCount;
  if (!Number.isSafeInteger(amountTenge) || amountTenge > 1000000000)
    throw new BadRequestException('APPLICATION_AMOUNT_INVALID');
  return {
    priceUnit: s.priceUnit,
    priceTenge: s.priceTenge,
    recipient: s.recipient,
    qrData: s.qrData,
    agreement: s.agreement,
    amountTenge,
    currency: 'KZT',
  };
}
