import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseService } from '../../database/database.service.js';
import { AuthAttempts } from '../auth/auth-attempts.js';
import { assertSessionIdentity } from '../auth/access-guards.js';
import type { Principal } from '../auth/auth.types.js';
import { phoneNumber, digest } from './coach-model.js';
import type { PhoneCodeDto, PhoneVerifyDto } from './coaches.dto.js';
@Injectable()
export class PhoneVerificationService {
  private readonly attempts = new AuthAttempts();
  constructor(private readonly db: DatabaseService) {}
  available() {
    return (
      /^AC[0-9a-f]{32}$/i.test(process.env.TWILIO_ACCOUNT_SID ?? '') &&
      /^VA[0-9a-f]{32}$/i.test(process.env.TWILIO_VERIFY_SERVICE_SID ?? '') &&
      !!process.env.TWILIO_AUTH_TOKEN
    );
  }
  private async provider(resource: string, body: Record<string, string>) {
    if (!this.available()) throw new ServiceUnavailableException('SMS_NOT_CONFIGURED');
    let response: Response;
    try {
      response = await fetch(
        `https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/${resource}`,
        {
          method: 'POST',
          headers: {
            Authorization:
              'Basic ' +
              Buffer.from(
                `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`,
              ).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams(body),
          signal: AbortSignal.timeout(10000),
        },
      );
    } catch {
      throw new ServiceUnavailableException('SMS_UNAVAILABLE');
    }
    if (!response.ok) throw new BadRequestException('SMS_CODE_INVALID_OR_UNAVAILABLE');
    return response.json() as Promise<{ status: string; sid: string }>;
  }
  async request(dto: PhoneCodeDto, address: string | undefined, user?: Principal) {
    if (!this.available()) throw new ServiceUnavailableException('SMS_NOT_CONFIGURED');
    if (dto.purpose === 'LINK' && !user) throw new UnauthorizedException('AUTH_REQUIRED');
    if (dto.purpose === 'LINK' && !['SUPER_ADMIN', 'ORGANIZER', 'COACH'].includes(user!.role))
      throw new UnauthorizedException('FORBIDDEN');
    const phone = phoneNumber(dto.phone),
      addressHash = digest(['sms-address', address ?? 'unknown']);
    const challenge = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${phone}, 0))`;
      const old = await tx.phoneVerification.findUnique({ where: { id: dto.id } });
      if (old) {
        if (
          old.phone !== phone ||
          old.purpose !== dto.purpose ||
          old.actorId !== (dto.purpose === 'LINK' ? user!.id : null)
        )
          throw new ConflictException('COMMAND_ID_REUSED');
        if (old.consumedAt || old.expiresAt.getTime() < Date.now())
          throw new ConflictException('SMS_CODE_INVALID');
        return { ...old, reused: true };
      }
      const recent = await tx.phoneVerification.count({
        where: { phone, createdAt: { gt: new Date(Date.now() - 60000) } },
      });
      const network = await tx.phoneVerification.count({
        where: { addressHash, createdAt: { gt: new Date(Date.now() - 3600000) } },
      });
      const daily = await tx.phoneVerification.count({
        where: { phone, createdAt: { gt: new Date(Date.now() - 86400000) } },
      });
      if (recent || network >= 20 || daily >= 10) throw new HttpException('TRY_LATER', 429);
      if (dto.purpose === 'LINK') await assertSessionIdentity(tx, user!);
      const created = await tx.phoneVerification.create({
        data: {
          id: dto.id,
          phone,
          purpose: dto.purpose,
          actorId: dto.purpose === 'LINK' ? user!.id : null,
          addressHash,
          expiresAt: new Date(Date.now() + 600000),
        },
      });
      return { ...created, reused: false };
    });
    // Repeated delivery is not assumed successful; an expired/reused challenge cannot verify.
    try {
      if (!challenge.reused) {
        const sent = await this.provider('Verifications', { To: phone, Channel: 'sms' });
        if (sent.status !== 'pending') throw new ServiceUnavailableException('SMS_UNAVAILABLE');
      }
    } catch (e) {
      await this.db.phoneVerification.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      });
      throw e;
    }
    return { challengeId: challenge.id, expiresAt: challenge.expiresAt };
  }
  async verify(dto: PhoneVerifyDto, user?: Principal) {
    const challenge = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PhoneVerification" WHERE id=${dto.challengeId} FOR UPDATE`;
      const row = await tx.phoneVerification.findUnique({ where: { id: dto.challengeId } });
      if (!row || row.consumedAt || row.expiresAt.getTime() < Date.now() || row.attempts >= 5)
        throw new UnauthorizedException('SMS_CODE_INVALID');
      if (row.purpose === 'LINK' && row.actorId !== user?.id)
        throw new UnauthorizedException('AUTH_REQUIRED');
      return tx.phoneVerification.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
      });
    });
    const result = await this.provider('VerificationCheck', {
      To: challenge.phone,
      Code: dto.code,
    });
    if (result.status !== 'approved') throw new UnauthorizedException('SMS_CODE_INVALID');
    const salt = randomBytes(16).toString('hex'),
      passwordHash = dto.password
        ? salt + ':' + scryptSync(dto.password, salt, 64).toString('hex')
        : undefined;
    if (challenge.purpose !== 'LINK' && !passwordHash)
      throw new BadRequestException('PASSWORD_REQUIRED');
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PhoneVerification" WHERE id=${challenge.id} FOR UPDATE`;
      const current = await tx.phoneVerification.findUniqueOrThrow({ where: { id: challenge.id } });
      if (current.consumedAt || current.expiresAt.getTime() < Date.now())
        throw new UnauthorizedException('SMS_CODE_INVALID');
      await tx.phoneVerification.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date(), verifiedAt: new Date() },
      });
      let account = await tx.user.findUnique({ where: { phone: challenge.phone } });
      if (challenge.purpose === 'REGISTER') {
        if (account) throw new ConflictException('PHONE_ALREADY_REGISTERED');
        if (!dto.name?.trim()) throw new BadRequestException('NAME_REQUIRED');
        account = await tx.user.create({
          data: {
            phone: challenge.phone,
            phoneVerifiedAt: new Date(),
            name: dto.name.trim(),
            passwordHash,
            role: 'COACH',
          },
        });
      } else if (challenge.purpose === 'RESET') {
        if (!account?.phoneVerifiedAt) throw new UnauthorizedException('SMS_CODE_INVALID');
        await tx.user.update({ where: { id: account.id }, data: { passwordHash } });
        await tx.session.deleteMany({ where: { userId: account.id } });
      } else {
        if (!user) throw new UnauthorizedException('AUTH_REQUIRED');
        await assertSessionIdentity(tx, user);
        if (account && account.id !== user.id)
          throw new ConflictException('PHONE_ALREADY_REGISTERED');
        account = await tx.user.update({
          where: { id: user.id },
          data: { phone: challenge.phone, phoneVerifiedAt: new Date() },
        });
      }
      await tx.auditEvent.create({
        data: {
          actorId: account!.id,
          tournamentId: 'SYSTEM',
          entityId: account!.id,
          action: 'PHONE_' + challenge.purpose,
          payload: { challengeId: challenge.id },
        },
      });
      return { id: account!.id };
    });
  }
  async login(phone: string, password: string, address?: string) {
    const normalized = phoneNumber(phone);
    return this.attempts.run('login', normalized, address, async () => {
      const user = await this.db.user.findUnique({ where: { phone: normalized } });
      const [salt, hash] = (
        user?.passwordHash ?? '00000000000000000000000000000000:' + '00'.repeat(64)
      ).split(':');
      const derived = scryptSync(password, salt, 64);
      if (!user?.phoneVerifiedAt || !timingSafeEqual(derived, Buffer.from(hash, 'hex')))
        throw new UnauthorizedException('INVALID_CREDENTIALS');
      return user;
    });
  }
  async changePassword(user: Principal, currentPassword: string, password: string) {
    const salt = randomBytes(16).toString('hex');
    return this.db.$transaction(async (tx) => {
      await assertSessionIdentity(tx, user);
      const account = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      const [oldSalt, oldHash] = (
        account.passwordHash ?? '00000000000000000000000000000000:' + '00'.repeat(64)
      ).split(':');
      if (!timingSafeEqual(scryptSync(currentPassword, oldSalt, 64), Buffer.from(oldHash, 'hex')))
        throw new UnauthorizedException('INVALID_CREDENTIALS');
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: salt + ':' + scryptSync(password, salt, 64).toString('hex') },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.auditEvent.create({
        data: {
          actorId: user.id,
          tournamentId: 'SYSTEM',
          entityId: user.id,
          action: 'PASSWORD_CHANGED',
          payload: { sessionsRevoked: true },
        },
      });
      return { changed: true };
    });
  }
}
