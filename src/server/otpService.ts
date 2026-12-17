/**
 * Legacy custom numeric OTP service — intentionally disabled.
 *
 * GigLink V1 uses Firebase Auth verification action links as the only
 * authoritative email-verification mechanism. This compatibility module
 * remains so stale imports fail closed instead of reintroducing custom OTP
 * verification, disk persistence, email-only lookups, or cooldown bypasses.
 *
 * @deprecated Use Firebase Auth sendEmailVerification/applyActionCode.
 */

export interface OtpSessionRecord {
  userId: string;
  email: string;
  otpHash: string;
  oobCode?: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: number;
  lastSentAt: number;
  isLocked: boolean;
}

export interface SendOtpOptions {
  userId: string;
  email: string;
  idToken?: string;
  oobCode?: string;
  /** @deprecated Custom OTP cooldown bypass is unsupported and ignored. */
  forceBypassCooldown?: boolean;
}

export interface SendOtpResult {
  success: boolean;
  message: string;
  cooldownRemaining: number;
  expiresAt: number;
  devCode?: string;
}

export interface VerifyOtpResult {
  success: boolean;
  error?: string;
  code?: 'OTP_INVALID' | 'OTP_EXPIRED' | 'OTP_LOCKED' | 'NOT_FOUND' | 'ALREADY_VERIFIED';
  remainingAttempts?: number;
  oobCode?: string;
}

const DISABLED_MESSAGE =
  'Custom numeric email verification is disabled. Use the Firebase verification link sent to the account email.';

export class OtpManager {
  /** @deprecated Numeric OTP generation is disabled. */
  public generateSecureOtp(): string {
    throw new Error(DISABLED_MESSAGE);
  }

  /** @deprecated Numeric OTP hashing is disabled. */
  public hashOtp(_otp: string): string {
    throw new Error(DISABLED_MESSAGE);
  }

  /** @deprecated This method always fails closed. */
  public sendOtp(_options: SendOtpOptions): SendOtpResult {
    return {
      success: false,
      message: DISABLED_MESSAGE,
      cooldownRemaining: 0,
      expiresAt: 0,
    };
  }

  /** @deprecated Numeric OTPs can never verify Firebase email ownership. */
  public verifyOtp(_userId: string, _email: string, _inputOtp: string): VerifyOtpResult {
    return {
      success: false,
      error: DISABLED_MESSAGE,
      code: 'NOT_FOUND',
      remainingAttempts: 0,
    };
  }

  public clearAll(): void {
    // No custom OTP state is retained.
  }

  public getActiveCount(): number {
    return 0;
  }
}

export const defaultOtpManager = new OtpManager();
