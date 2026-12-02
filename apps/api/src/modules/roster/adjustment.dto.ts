import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
export class AdjustmentPreviewDto {
  @IsIn(['EDIT', 'ADD', 'TRANSFER']) action!: 'EDIT' | 'ADD' | 'TRANSFER';
  @IsOptional() @IsUUID() entryId?: string;
  @IsUUID() proposedEntryId!: string;
  @IsUUID() categoryId!: string;
  @IsUUID() clubId!: string;
  @IsOptional() @IsUUID() athleteId?: string;
  @IsString() @Length(1, 80) firstName!: string;
  @IsString() @Length(1, 80) lastName!: string;
  @IsInt() @Min(1900) birthYear!: number;
  @IsIn(['MALE', 'FEMALE']) gender!: 'MALE' | 'FEMALE';
  @IsString() @Length(0, 500) reason: string = '';
}
export class AdjustmentCommitDto extends AdjustmentPreviewDto {
  @IsUUID() id!: string;
  @IsInt() @Min(0) expectedRevision!: number;
  @IsString() @Matches(/^[a-f0-9]{64}$/) impactToken!: string;
}
