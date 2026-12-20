import { describe, expect, it } from 'vitest';
import { OtpManager } from '../server/otpService';

describe('legacy numeric OTP is disabled', () => {
  it('never issues or exposes a numeric verification code', () => {
    const manager = new OtpManager();
    const result = manager.sendOtp({ userId: 'u1', email: 'user@example.test', forceBypassCooldown: true });
    expect(result.success).toBe(false);
    expect(result.devCode).toBeUndefined();
    expect(result.cooldownRemaining).toBe(0);
    expect(manager.getActiveCount()).toBe(0);
  });

  it('rejects every numeric OTP and cannot produce an action code', () => {
    const manager = new OtpManager();
    for (const code of ['', '000000', '123456', '999999', 'not-a-code']) {
      const result = manager.verifyOtp('u1', 'user@example.test', code);
      expect(result.success).toBe(false);
      expect(result.code).toBe('NOT_FOUND');
      expect(result.oobCode).toBeUndefined();
    }
  });

  it('throws if legacy generation or hashing is called', () => {
    const manager = new OtpManager();
    expect(() => manager.generateSecureOtp()).toThrow(/disabled/i);
    expect(() => manager.hashOtp('123456')).toThrow(/disabled/i);
  });
});
