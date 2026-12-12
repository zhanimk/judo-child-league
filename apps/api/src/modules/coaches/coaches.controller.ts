import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Public, CurrentUser } from '../auth/auth.guard.js';
import { AuthService } from '../auth/auth.service.js';
import { RuntimeConfig } from '../../infrastructure/runtime-config.js';
import type { AuthRequest, Principal, CookieResponse } from '../auth/auth.types.js';
import { CoachesService } from './coaches.service.js';
import { PhoneVerificationService } from './phone-verification.service.js';
import {
  ReviewApplicationRowDto,
  PaymentRequestDto,
  SupplementReceiptDto,
  PaymentRequestActionDto,
  CoachCommandDto,
  AmendApplicationDto,
  AcceptRowDto,
  AcceptRowPreviewDto,
  ApplicationDraftDto,
  CoachProfileDto,
  CoachAgreementDto,
  IdentityUploadDto,
  SettingsCommandDto,
  SubmitApplicationDto,
  PaymentApproveDto,
  PaymentReportDto,
  ReviewApplicationDto,
  CoachRequestDto,
  ResolveCoachRequestDto,
  PhoneCodeDto,
  PhoneVerifyDto,
  PhoneLoginDto,
  ChangeCoachPasswordDto,
} from './coaches.dto.js';
@Controller('coach')
export class CoachesController {
  constructor(
    private readonly service: CoachesService,
    private readonly phone: PhoneVerificationService,
    private readonly auth: AuthService,
    private readonly config: RuntimeConfig,
  ) {}
  @Public() @Get('capabilities') capabilities() {
    return { smsAvailable: this.phone.available() };
  }
  @Public() @Post('phone/request') requestPhone(
    @Body() dto: PhoneCodeDto,
    @Req() req: AuthRequest,
  ) {
    return this.phone.request(dto, req.ip);
  }
  @Header('Cache-Control', 'no-store')
  @Post('phone/link/request')
  requestLink(@Body() dto: PhoneCodeDto, @Req() req: AuthRequest, @CurrentUser() user: Principal) {
    return this.phone.request({ ...dto, purpose: 'LINK' }, req.ip, user);
  }
  @Public() @Post('phone/verify') verifyPhone(@Body() dto: PhoneVerifyDto) {
    return this.phone.verify(dto);
  }
  @Header('Cache-Control', 'no-store')
  @Post('phone/link/verify')
  verifyLink(@Body() dto: PhoneVerifyDto, @CurrentUser() user: Principal) {
    return this.phone.verify(dto, user);
  }
  @Public() @Post('login') async login(
    @Body() dto: PhoneLoginDto,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ) {
    const user = await this.phone.login(dto.phone, dto.password, req.ip);
    const token = await this.auth.session(user.id);
    res.setHeader(
      'Set-Cookie',
      `judo_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${this.config.cookieSecure ? '; Secure' : ''}`,
    );
    return { name: user.name, role: user.role };
  }
  @Header('Cache-Control', 'no-store')
  @Post('password')
  password(@Body() dto: ChangeCoachPasswordDto, @CurrentUser() user: Principal) {
    return this.phone.changePassword(user, dto.currentPassword, dto.password);
  }
  @Header('Cache-Control', 'no-store')
  @Get('profile')
  profile(@CurrentUser() user: Principal) {
    return this.service.profile(user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('profile')
  saveProfile(@Body() dto: CoachProfileDto, @CurrentUser() user: Principal) {
    return this.service.saveProfile(dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('profile/document')
  upload(@Body() dto: IdentityUploadDto, @CurrentUser() user: Principal) {
    return this.service.uploadIdentity(dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('profile/agreement')
  agreement(@Body() dto: CoachAgreementDto, @CurrentUser() user: Principal) {
    return this.service.acceptAgreement(dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Get('profiles/:id/document')
  async document(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: Principal,
    @Res() res: { setHeader: (key: string, value: string) => void; send: (data: Buffer) => void },
  ) {
    const file = await this.service.identity(id, user);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="identity.' +
        (file.mime === 'application/pdf'
          ? 'pdf'
          : file.mime === 'image/png'
            ? 'png'
            : file.mime === 'image/webp'
              ? 'webp'
              : 'jpg') +
        '"',
    );
    res.send(file.bytes);
  }
  @Header('Cache-Control', 'no-store')
  @Get('directory')
  directory(@CurrentUser() user: Principal) {
    return this.service.directory(user);
  }
  @Header('Cache-Control', 'no-store')
  @Get('catalog')
  catalog(@CurrentUser() user: Principal) {
    return this.service.catalog(user);
  }
  @Header('Cache-Control', 'no-store')
  @Get('applications')
  list(@CurrentUser() user: Principal) {
    return this.service.list(user);
  }
  @Header('Cache-Control', 'no-store')
  @Get('applications/:id/payment-receipt')
  async receipt(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: Principal,
    @Res() res: { setHeader: (key: string, value: string) => void; send: (data: Buffer) => void },
  ) {
    const file = await this.service.paymentReceipt(id, user);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="payment-receipt.' +
        (file.mime === 'application/pdf'
          ? 'pdf'
          : file.mime === 'image/png'
            ? 'png'
            : file.mime === 'image/webp'
              ? 'webp'
              : 'jpg') +
        '"',
    );
    res.send(file.bytes);
  }
  @Header('Cache-Control', 'no-store')
  @Get('applications/:id/submissions/:submissionId/payment-receipt')
  async submissionReceipt(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @CurrentUser() user: Principal,
    @Res() res: { setHeader: (key: string, value: string) => void; send: (data: Buffer) => void },
  ) {
    const file = await this.service.paymentReceipt(id, user, submissionId);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="payment-receipt.' +
        (file.mime === 'application/pdf'
          ? 'pdf'
          : file.mime === 'image/png'
            ? 'png'
            : file.mime === 'image/webp'
              ? 'webp'
              : 'jpg') +
        '"',
    );
    res.send(file.bytes);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id')
  draft(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplicationDraftDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.draft(id, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Get('applications/:id/terms')
  terms(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: Principal) {
    return this.service.terms(id, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/submit')
  submit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitApplicationDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.submit(id, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/payment-report')
  report(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaymentReportDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.reportPayment(id, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/requests')
  request(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CoachRequestDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.requestChange(id, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Get('tournaments/:id/settings')
  getSettings(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: Principal) {
    return this.service.getSettings(id, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('tournaments/:id/settings')
  saveSettings(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SettingsCommandDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.saveSettings(id, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Get('tournaments/:id/applications')
  adminList(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: Principal) {
    return this.service.list(user, id);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/payment-approve')
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaymentApproveDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.approvePayment(id, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/review')
  review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewApplicationDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.review(id, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/rows/:rowId/preview')
  rowPreview(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rowId', ParseUUIDPipe) rowId: string,
    @Body() dto: AcceptRowPreviewDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.rowPreview(id, rowId, dto.clubId, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/rows/:rowId/accept')
  rowAccept(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rowId', ParseUUIDPipe) rowId: string,
    @Body() dto: AcceptRowDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.acceptRow(id, rowId, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/requests/:requestId')
  resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: ResolveCoachRequestDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.resolveRequest(id, requestId, dto, user);
  }
  @Header('Cache-Control', 'no-store') @Get('applications/:id/submissions') submissions(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: Principal,
  ) {
    return this.service.submissions(id, user);
  }
  @Get('applications/:id/submissions/:submissionId/document') async submissionDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @CurrentUser() user: Principal,
    @Res() res: { setHeader: (key: string, value: string) => void; send: (data: Buffer) => void },
  ) {
    const file = await this.service.submissionDocument(id, submissionId, user);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="identity.' + (file.mime === 'application/pdf' ? 'pdf' : 'image') + '"',
    );
    res.send(file.bytes);
  }
  @Header('Cache-Control', 'no-store') @Post('applications/:id/amend') amend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AmendApplicationDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.amend(id, dto, user);
  }
  @Header('Cache-Control', 'no-store') @Get('directory/profiles/:id') profileDetail(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: Principal,
  ) {
    return this.service.directoryDetail(id, 'profile', user);
  }
  @Header('Cache-Control', 'no-store') @Get('directory/manual/:id') manualDetail(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: Principal,
  ) {
    return this.service.directoryDetail(id, 'manual', user);
  }
  @Header('Cache-Control', 'no-store') @Get('notifications') notifications(
    @CurrentUser() user: Principal,
  ) {
    return this.service.notifications(user);
  }
  @Header('Cache-Control', 'no-store') @Post('notifications/:id/read') readNotification(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CoachCommandDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.readNotification(id, dto, user);
  }
  @Header('Cache-Control', 'no-store') @Post('applications/:id/payment-requests') requestPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaymentRequestDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.requestPayment(id, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/payment-requests/:requestId/receipt')
  uploadSupplement(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: SupplementReceiptDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.uploadSupplement(id, requestId, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Post('applications/:id/payment-requests/:requestId/command')
  paymentRequestAction(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: PaymentRequestActionDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.paymentRequestAction(id, requestId, dto, user);
  }
  @Header('Cache-Control', 'no-store')
  @Get('applications/:id/payment-requests/:requestId/receipts/:receiptId')
  async supplementReceipt(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Param('receiptId', ParseUUIDPipe) receiptId: string,
    @CurrentUser() user: Principal,
    @Res() res: { setHeader: (key: string, value: string) => void; send: (data: Buffer) => void },
  ) {
    const file = await this.service.supplementReceipt(id, requestId, receiptId, user);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="supplement-receipt.' +
        (file.mime === 'application/pdf'
          ? 'pdf'
          : file.mime === 'image/png'
            ? 'png'
            : file.mime === 'image/webp'
              ? 'webp'
              : 'jpg') +
        '"',
    );
    res.send(file.bytes);
  }
  @Header('Cache-Control', 'no-store') @Post('applications/:id/rows/:rowId/review') reviewRow(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rowId', ParseUUIDPipe) rowId: string,
    @Body() dto: ReviewApplicationRowDto,
    @CurrentUser() user: Principal,
  ) {
    return this.service.reviewRow(id, rowId, dto, user);
  }
}
