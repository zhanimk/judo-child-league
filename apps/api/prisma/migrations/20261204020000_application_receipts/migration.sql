ALTER TABLE "CoachApplication" ADD COLUMN "paymentReceiptBytes" BYTEA,
 ADD COLUMN "paymentReceiptMime" TEXT, ADD COLUMN "paymentReceiptTermsHash" TEXT;
ALTER TABLE "CoachSubmission" ADD COLUMN "paymentReceiptBytes" BYTEA,
 ADD COLUMN "paymentReceiptMime" TEXT;
