import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
export class CoachCommandDto {
  @IsUUID() id!: string;
  @IsInt() @Min(0) expectedRevision!: number;
}
export class RegistrationSettingsDto {
  @IsBoolean() open!: boolean;
  @IsOptional() @IsString() @Length(0, 40) closesAt?: string;
  @IsIn(['ATHLETE', 'TEAM']) priceUnit!: 'ATHLETE' | 'TEAM';
  @IsInt() @Min(1) @Max(10000000) priceTenge!: number;
  @IsString() @Length(2, 200) recipient!: string;
  @IsString() @Length(1, 600000) qrData!: string;
  @IsString() @Length(10, 12000) agreement!: string;
}
export class SettingsCommandDto extends CoachCommandDto {
  @ValidateNested() @Type(() => RegistrationSettingsDto) settings!: RegistrationSettingsDto;
}
export class CoachProfileDto extends CoachCommandDto {
  @IsString() @Length(2, 80) name!: string;
  @IsString() @Length(2, 120) clubName!: string;
}
export class IdentityUploadDto extends CoachCommandDto {
  @IsString() @Length(10, 7000000) data!: string;
}
export class CoachAgreementDto extends CoachCommandDto {
  @IsBoolean() accepted!: boolean;
  @IsString() @Matches(/^[a-f0-9]{64}$/) termsHash!: string;
}
export class ApplicationRowDto {
  @IsUUID() id!: string;
  @IsUUID() categoryId!: string;
  @IsString() @Length(1, 80) firstName!: string;
  @IsString() @Length(1, 80) lastName!: string;
  @IsInt() @Min(1900) @Max(2100) birthYear!: number;
  @IsIn(['MALE', 'FEMALE']) gender!: 'MALE' | 'FEMALE';
}
export class ApplicationDraftDto extends CoachCommandDto {
  @IsOptional() @IsIn(['COACH', 'ADMIN']) source?: 'COACH' | 'ADMIN';
  @IsUUID() tournamentId!: string;
  @IsString() @Length(2, 80) coachName!: string;
  @IsString() @Length(2, 120) clubName!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(128)
  @ArrayUnique((row: ApplicationRowDto) => row.id)
  @ValidateNested({ each: true })
  @Type(() => ApplicationRowDto)
  rows!: ApplicationRowDto[];
}
export class SubmitApplicationDto extends CoachCommandDto {
  @IsBoolean() accepted!: boolean;
  @IsString() @Matches(/^[a-f0-9]{64}$/) termsHash!: string;
  @IsOptional() @IsString() @Length(3, 1000) responsibilityBasis?: string;
  @IsOptional() @IsString() @Length(10, 7000000) receiptData?: string;
}
export class PaymentReportDto extends CoachCommandDto {
  @IsString() @Length(3, 500) note!: string;
}
export class PaymentApproveDto extends CoachCommandDto {
  @IsOptional() @IsUUID() paymentRequestId?: string;
  @IsString() @Length(3, 160) transactionReference!: string;
  @IsInt() @Min(1) @Max(1000000000) amountTenge!: number;
}
export class ReviewApplicationDto extends CoachCommandDto {
  @IsIn(['RETURN', 'CANCEL']) action!: 'RETURN' | 'CANCEL';
  @IsString() @Length(3, 1000) note!: string;
}
export class AcceptRowPreviewDto {
  @IsUUID() clubId!: string;
}
export class AcceptRowDto extends CoachCommandDto {
  @IsUUID() clubId!: string;
  @IsInt() @Min(0) rosterRevision!: number;
  @IsString() @Matches(/^[a-f0-9]{64}$/) impactToken!: string;
}
export class CoachRequestDto extends CoachCommandDto {
  @IsIn(['CORRECTION', 'ADDITION', 'TRANSFER']) kind!: 'CORRECTION' | 'ADDITION' | 'TRANSFER';
  @IsString() @Length(3, 2000) description!: string;
}
export class ResolveCoachRequestDto extends CoachCommandDto {
  @IsIn(['RESOLVED', 'REJECTED']) status!: 'RESOLVED' | 'REJECTED';
  @IsString() @Length(3, 1000) resolution!: string;
}
export class PhoneCodeDto {
  @IsUUID() id!: string;
  @IsString() @Length(10, 30) phone!: string;
  @IsIn(['REGISTER', 'RESET', 'LINK']) purpose!: 'REGISTER' | 'RESET' | 'LINK';
}
export class PhoneVerifyDto {
  @IsUUID() challengeId!: string;
  @IsString() @Matches(/^\d{4,10}$/) code!: string;
  @IsOptional() @IsString() @Length(12, 128) password?: string;
  @IsOptional() @IsString() @Length(2, 80) name?: string;
}
export class PhoneLoginDto {
  @IsString() @Length(10, 30) phone!: string;
  @IsString() @Length(1, 128) password!: string;
}
export class ChangeCoachPasswordDto {
  @IsString() @Length(1, 128) currentPassword!: string;
  @IsString() @Length(12, 128) password!: string;
}

export class AmendApplicationDto extends ApplicationDraftDto {
  @IsBoolean() responsibilityAccepted!: boolean;
  @IsOptional() @IsString() @Length(0, 1000) responsibilityBasis?: string;
}

export class PaymentRequestDto extends CoachCommandDto {
  @IsOptional() @IsString() @Length(0, 1000) note?: string;
}
export class SupplementReceiptDto extends CoachCommandDto {
  @IsString() @Length(10, 7000000) receiptData!: string;
}
export class PaymentRequestActionDto extends PaymentRequestDto {
  @IsIn(['CANCEL', 'RETURN']) action!: 'CANCEL' | 'RETURN';
}

export class ReviewApplicationRowDto extends CoachCommandDto {
  @IsIn(['PENDING', 'CHANGES_REQUESTED', 'REJECTED']) status!:
    'PENDING' | 'CHANGES_REQUESTED' | 'REJECTED';
  @IsOptional() @IsString() @Length(0, 1000) note?: string;
}
